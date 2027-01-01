import { brotliDecompressSync } from "node:zlib";
import {
  aircraftAt,
  airlineCodeOf,
  encodeSnapshot,
  type FlightTable,
  type Live,
  readSnapshot,
  UNKNOWN_AIRPORT,
} from "@flight-tracker/contracts";
import type { FeedStore, Newest, PollState, SavedVersion } from "../../data/feed-store.ts";
import type { Positions, ReportedAircraft } from "../../data/position-provider.ts";
import type { SpareStore } from "../../data/spare-store.ts";
import type { TrackStore } from "../../data/track-store.ts";
import { compress, filesOf, usefulOf } from "../modules/airspace/index.ts";
import type { Feed } from "../modules/feed/index.ts";
import type { Flights } from "../modules/flights/index.ts";

export type UpdateService = {
  /**
   * Somebody is watching, and this is what they saw. If it is time for a new picture, this gets and saves it.
   * Never throws: whoever asked already has their answer.
   */
  ifDue(seen: Newest): Promise<void>;
};

/** Often enough to be worth looking at. Vercel's free plan allows 2,000 writes a month, and this makes 1,440. */
const SPARE_EVERY = 30 * 60_000;

export function createUpdateService(deps: {
  feed: Feed;
  flights: Pick<Flights, "describe">;
  store: FeedStore;
  tracks: Pick<TrackStore, "add">;
  spares: Pick<SpareStore, "save">;
  warn: (problem: unknown, message: string) => void;
}): UpdateService {
  const { feed, flights, store, tracks, spares, warn } = deps;
  const { source } = feed;
  let working: Promise<void> | undefined;

  async function attempt<T>(message: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      warn(error, message);
      return undefined;
    }
  }

  /** Visitors only get flights whose route is known. Without any routes they get everybody. */
  async function choose(observedAt: number, flying: ReportedAircraft[]) {
    // As visitors get them, because a rounded position or heading can decide whether a route fits.
    const world = readSnapshot(encodeSnapshot(observedAt, flying).buffer);
    const table = await attempt("The routes could not be looked up", () =>
      flights.describe(
        flying.map((_, i) => aircraftAt(world, i)),
        flying.map(({ callsign }) => callsign),
      ),
    );
    // An empty globe would be worse.
    if (!table) return { shown: flying, table: null };
    const known = flying.map((_, i) => i).filter((i) => table.from[i] !== UNKNOWN_AIRPORT);
    const shown = known.flatMap((i) => flying[i] ?? []);
    return { shown, table: onlyThese(table, known, shown) };
  }

  async function publish(positions: Positions, before: Newest["version"]): Promise<SavedVersion | null> {
    const useful = usefulOf(positions, before);
    if (!useful) return null;
    const { observedAt, all, flying } = useful;
    const { shown, table } = await choose(observedAt, flying);
    const version: SavedVersion = {
      observedAt,
      flying: flying.length,
      ...filesOf(observedAt, shown),
      flights: table && compress(new TextEncoder().encode(JSON.stringify(table))),
    };
    await Promise.all([store.saveVersion(source, version), tracks.add(source, observedAt, all)]);
    return version;
  }

  async function keepSpare({ observedAt, world }: SavedVersion) {
    const live: Live = {
      version: observedAt,
      observedAt,
      answeredAt: Date.now() / 1_000,
      nextUpdateAt: Math.ceil(Date.now() / 1_000),
      source,
    };
    await spares.save({ live, world: brotliDecompressSync(world).toString("base64") });
  }

  async function update(seen: Newest) {
    const result = await feed.poll(seen.poll);
    if (!result) return;
    const { outcome, state, ...poll } = result;
    if ("error" in outcome) {
      warn(outcome.error, "Polling for positions failed");
      await finish(state);
      await store.savePoll(source, { ...poll, aircraft: null, error: outcome.error });
      return;
    }
    // The picture first. Whoever sees that the poll is over must also see what came of it.
    const version = await attempt("The positions could not be published", () =>
      publish(outcome.positions, seen.version),
    );
    const now = Date.now();
    const spareIsDue = version && now - (state.spareSavedAt ?? 0) >= SPARE_EVERY;
    await finish(spareIsDue ? { ...state, spareSavedAt: now } : state);
    const aircraft = outcome.positions.aircraft.length;
    await store.savePoll(source, { ...poll, aircraft, error: null });
    if (spareIsDue) await attempt("The spare copy could not be saved", () => keepSpare(version));
  }

  async function finish(state: PollState) {
    // Took so long that another copy of the API has started over. What that one learns is newer.
    if (!(await store.change(source, state))) warn(source, "A poll ended too late to count");
  }

  return {
    ifDue(seen) {
      working ??= attempt("The update could not be saved", () => update(seen)).finally(() => {
        working = undefined;
      });
      return working;
    },
  };
}

/** Everyone without a route is left out, so the airports are still exactly those in use. */
function onlyThese(table: FlightTable, known: number[], shown: readonly ReportedAircraft[]): FlightTable {
  const flying = new Set(shown.map(({ callsign }) => airlineCodeOf(callsign)));
  return {
    airlines: table.airlines.filter(({ icao }) => flying.has(icao)),
    airports: table.airports,
    from: known.map((i) => table.from[i] ?? UNKNOWN_AIRPORT),
    to: known.map((i) => table.to[i] ?? UNKNOWN_AIRPORT),
  };
}
