import {
  aircraftAt,
  encodeSnapshot,
  readSnapshot,
  type Snapshot,
  UNKNOWN_AIRPORT,
} from "@flight-tracker/contracts";
import type { FeedStore } from "../../data/feed-store.ts";
import type { Positions } from "../../data/position-provider.ts";
import type { Airspace, Shown } from "../modules/airspace/index.ts";
import type { PollMemory, PollResult } from "../modules/feed/index.ts";
import type { Flights } from "../modules/flights/index.ts";

export type HistoryService = {
  /** Call once, before polling starts. */
  restore(): Promise<PollMemory | undefined>;
  /** Turns a poll into a new version, and remembers both. */
  record(result: PollResult): Promise<void>;
};

/**
 * Visitors only get flights whose route is known. They are served from memory, so a database problem is
 * reported and otherwise ignored.
 */
export function createHistoryService(deps: {
  source: string;
  airspace: Airspace;
  flights: Pick<Flights, "describe">;
  store: FeedStore;
  warn: (problem: unknown, message: string) => void;
}): HistoryService {
  const { source, airspace, flights, store, warn } = deps;

  async function attempt<T>(message: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      warn(error, message);
      return undefined;
    }
  }

  /** Undefined while we can't look up any route. Then everybody is shown, because an empty globe is worse. */
  async function withRoute(world: Snapshot, callsigns: readonly string[]): Promise<Shown | undefined> {
    const aircraft = Array.from({ length: world.count }, (_, i) => aircraftAt(world, i));
    const table = await attempt("The routes could not be looked up", () =>
      flights.describe(aircraft, callsigns),
    );
    if (!table) return undefined;
    const known = aircraft.filter((_, i) => (table.from[i] ?? UNKNOWN_AIRPORT) !== UNKNOWN_AIRPORT);
    return new Set(known.map(({ icao24 }) => icao24));
  }

  async function publish(positions: Positions) {
    const flying = positions.aircraft.filter((one) => !one.onGround);
    // As visitors get them, because a rounded position or heading can decide whether a route fits.
    const world = readSnapshot(encodeSnapshot(positions.observedAt, flying).buffer);
    const shown = await withRoute(
      world,
      flying.map(({ callsign }) => callsign),
    );
    return airspace.publish(positions, shown);
  }

  return {
    async restore() {
      await attempt("The last snapshot could not be restored", async () => {
        const saved = await store.lastSnapshot(source);
        if (!saved) return;
        // It may be from before there were routes, or before they mattered.
        const world = readSnapshot(Uint8Array.from(saved.world).buffer);
        airspace.restore(saved, await withRoute(world, saved.callsigns));
      });
      const poll = await attempt("The last poll could not be read", () => store.lastPoll(source));
      if (!poll) return undefined;
      const { startedAt, ...learned } = poll;
      return { lastPollAt: startedAt, ...learned };
    },

    async record({ outcome, ...poll }) {
      if ("error" in outcome) {
        warn(outcome.error, "Polling for positions failed");
        await attempt("The poll could not be saved", () =>
          store.savePoll(source, { ...poll, aircraft: null, error: outcome.error }),
        );
        return;
      }
      // Before anything is saved. Nearly all routes are in memory, so viewers don't wait for the database.
      const version = await attempt("The positions could not be published", () => publish(outcome.positions));
      const aircraft = outcome.positions.aircraft.length;
      await attempt("The poll could not be saved", () =>
        store.savePoll(source, { ...poll, aircraft, error: null }),
      );
      if (!version) return;
      const { observedAt, worldFile, callsigns } = version;
      await attempt("The snapshot could not be saved", () =>
        store.saveSnapshot(source, { observedAt, world: worldFile.plain, callsigns }),
      );
    },
  };
}
