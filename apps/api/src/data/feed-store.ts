import { z } from "zod";
import type { Database } from "./database.ts";

export type SavedPoll = {
  /** Unix milliseconds. */
  startedAt: number;
  durationMs: number;
  creditsLeft: number;
  /** Null if the poll failed. */
  aircraft: number | null;
  error: string | null;
  refillAt: number;
  refusedUntil: number | null;
};

export type LastPoll = {
  startedAt: number;
  creditsLeft: number;
  refillAt: number | null;
  refusedUntil: number | null;
};

export type SavedSnapshot = {
  /** Unix seconds. */
  observedAt: number;
  world: Uint8Array;
  callsigns: readonly string[];
};

/** What the feed needs to remember across restarts, kept apart for each source. */
export type FeedStore = {
  savePoll(source: string, poll: SavedPoll): Promise<void>;
  saveSnapshot(source: string, snapshot: SavedSnapshot): Promise<void>;
  lastPoll(source: string): Promise<LastPoll | null>;
  lastSnapshot(source: string): Promise<{ world: Uint8Array; callsigns: string[] } | null>;
};

const pollRow = z.object({
  started_at: z.date(),
  credits_left: z.number(),
  refill_at: z.date().nullable(),
  refused_until: z.date().nullable(),
});
const snapshotRow = z.object({ world: z.instanceof(Uint8Array), callsigns: z.array(z.string()) });

export function createFeedStore(database: Pick<Database, "query" | "migrate">): FeedStore {
  let ready: Promise<void> | undefined;

  /** The tables are prepared on first use, so the API can start while the database is still down. */
  async function query(text: string, values: unknown[]) {
    ready ??= database.migrate();
    try {
      await ready;
    } catch (error) {
      ready = undefined;
      throw error;
    }
    return database.query(text, values);
  }

  return {
    async savePoll(source, { startedAt, durationMs, creditsLeft, aircraft, error, refillAt, refusedUntil }) {
      await query(
        `insert into poll (source, started_at, duration_ms, credits_left, aircraft, error, refill_at, refused_until)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          source,
          new Date(startedAt),
          durationMs,
          creditsLeft,
          aircraft,
          error,
          new Date(refillAt),
          refusedUntil === null ? null : new Date(refusedUntil),
        ],
      );
    },
    async saveSnapshot(source, { observedAt, world, callsigns }) {
      await query(
        `insert into snapshot (source, observed_at, world, callsigns) values ($1, $2, $3, $4)
         on conflict (source) do update
           set observed_at = excluded.observed_at, world = excluded.world, callsigns = excluded.callsigns
           where snapshot.observed_at < excluded.observed_at`,
        [source, new Date(observedAt * 1_000), Buffer.from(world), callsigns],
      );
    },
    async lastPoll(source) {
      const rows = await query(
        `select started_at, credits_left, refill_at, refused_until from poll
         where source = $1 order by started_at desc limit 1`,
        [source],
      );
      if (!rows[0]) return null;
      const row = pollRow.parse(rows[0]);
      return {
        startedAt: row.started_at.getTime(),
        creditsLeft: row.credits_left,
        refillAt: row.refill_at?.getTime() ?? null,
        refusedUntil: row.refused_until?.getTime() ?? null,
      };
    },
    async lastSnapshot(source) {
      const rows = await query("select world, callsigns from snapshot where source = $1", [source]);
      return rows[0] ? snapshotRow.parse(rows[0]) : null;
    },
  };
}
