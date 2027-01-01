import { z } from "zod";
import type { Database } from "./database.ts";

/** What every copy of the API has to agree on about one source. Times are Unix milliseconds. */
export type PollState = {
  /** Goes up with each change. Zero if nothing was saved yet. */
  revision: number;
  lastPollAt: number | null;
  creditsLeft: number;
  /** When we expect the credits back. */
  refillAt: number;
  /** How many polls in a row have failed. */
  failures: number;
  /** After a failure, the earliest moment to try again. */
  retryAt: number | null;
  /** Set if the provider told us to wait. */
  refusedUntil: number | null;
  /** A poll is under way until this moment at the latest. */
  busyUntil: number | null;
  /** When the spare copy outside the database was last renewed. */
  spareSavedAt: number | null;
};

/** One poll, kept to see later what happened and what it cost. */
export type SavedPoll = {
  startedAt: number;
  durationMs: number;
  creditsLeft: number;
  /** Null if the poll failed. */
  aircraft: number | null;
  error: string | null;
};

/** One picture of the sky. The files are compressed with brotli and ready to send. */
export type SavedVersion = {
  /** Unix seconds. */
  observedAt: number;
  /** How many were in the air, shown or not. */
  flying: number;
  world: Uint8Array;
  callsigns: Uint8Array;
  /** Null if there were no routes yet. */
  flights: Uint8Array | null;
};

/** The newest picture, and what is known about polling. */
export type Newest = {
  version: Pick<SavedVersion, "observedAt" | "flying"> | null;
  poll: PollState | null;
};

export type FeedStore = {
  newest(source: string): Promise<Newest>;
  /** Saves it if nobody else has since `state` was read, and returns what was saved. Otherwise null. */
  change(source: string, state: PollState): Promise<PollState | null>;
  savePoll(source: string, poll: SavedPoll): Promise<void>;
  saveVersion(source: string, version: SavedVersion): Promise<void>;
  version(source: string, observedAt: number): Promise<SavedVersion | null>;
};

/** A visitor may ask for a version after newer ones have appeared. A CDN can point to one 2 minutes old. */
const KEEP_SECONDS = 5 * 60;
/** And after a quiet night the last ones are hours old, with somebody just about to ask for them. */
const KEEP_AT_LEAST = 5;

const moment = z
  .date()
  .nullable()
  .transform((date) => date?.getTime() ?? null);
const pollRow = z
  .object({
    revision: z.number(),
    last_poll_at: moment,
    credits_left: z.number(),
    refill_at: z.date(),
    failures: z.number(),
    retry_at: moment,
    refused_until: moment,
    busy_until: moment,
    spare_saved_at: moment,
  })
  .transform(
    (row): PollState => ({
      revision: row.revision,
      lastPollAt: row.last_poll_at,
      creditsLeft: row.credits_left,
      refillAt: row.refill_at.getTime(),
      failures: row.failures,
      retryAt: row.retry_at,
      refusedUntil: row.refused_until,
      busyUntil: row.busy_until,
      spareSavedAt: row.spare_saved_at,
    }),
  );
const newestRow = z.object({ observed_at: z.date(), flying: z.number() });
const bytes = z.instanceof(Uint8Array);
const versionRow = z.object({
  flying: z.number(),
  world: bytes,
  callsigns: bytes,
  flights: bytes.nullable(),
});

const date = (time: number | null) => (time === null ? null : new Date(time));

export function createFeedStore(database: Pick<Database, "query">): FeedStore {
  const { query } = database;
  return {
    async newest(source) {
      // One question, because nearly every request asks it.
      const [row] = await query(
        `select poll_state.*, last.observed_at, last.flying
         from (select $1::text as source) as wanted
         left join poll_state using (source)
         left join lateral (
           select observed_at, flying from version
           where version.source = wanted.source order by observed_at desc limit 1
         ) as last on true`,
        [source],
      );
      const version = row?.observed_at ? newestRow.parse(row) : null;
      return {
        version: version && { observedAt: version.observed_at.getTime() / 1_000, flying: version.flying },
        poll: row?.revision ? pollRow.parse(row) : null,
      };
    },

    async change(source, state) {
      const revision = state.revision + 1;
      const saved = await query(
        `insert into poll_state (source, revision, last_poll_at, credits_left, refill_at, failures,
           retry_at, refused_until, busy_until, spare_saved_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (source) do update set
           revision = excluded.revision, last_poll_at = excluded.last_poll_at,
           credits_left = excluded.credits_left, refill_at = excluded.refill_at,
           failures = excluded.failures, retry_at = excluded.retry_at,
           refused_until = excluded.refused_until, busy_until = excluded.busy_until,
           spare_saved_at = excluded.spare_saved_at
         where poll_state.revision = excluded.revision - 1
         returning 1`,
        [
          source,
          revision,
          date(state.lastPollAt),
          state.creditsLeft,
          date(state.refillAt),
          state.failures,
          date(state.retryAt),
          date(state.refusedUntil),
          date(state.busyUntil),
          date(state.spareSavedAt),
        ],
      );
      return saved.length > 0 ? { ...state, revision } : null;
    },

    async savePoll(source, { startedAt, durationMs, creditsLeft, aircraft, error }) {
      await query(
        `insert into poll (source, started_at, duration_ms, credits_left, aircraft, error)
         values ($1, $2, $3, $4, $5, $6)`,
        [source, new Date(startedAt), durationMs, creditsLeft, aircraft, error],
      );
    },

    async saveVersion(source, { observedAt, flying, world, callsigns, flights }) {
      await query(
        `insert into version (source, observed_at, flying, world, callsigns, flights)
         values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
        [source, new Date(observedAt * 1_000), flying, world, callsigns, flights],
      );
      await query(
        `delete from version where source = $1 and observed_at < $2 and observed_at not in (
           select observed_at from version where source = $1 order by observed_at desc limit $3)`,
        [source, new Date((observedAt - KEEP_SECONDS) * 1_000), KEEP_AT_LEAST],
      );
    },

    async version(source, observedAt) {
      const [row] = await query(
        "select flying, world, callsigns, flights from version where source = $1 and observed_at = $2",
        [source, new Date(observedAt * 1_000)],
      );
      return row ? { observedAt, ...versionRow.parse(row) } : null;
    },
  };
}
