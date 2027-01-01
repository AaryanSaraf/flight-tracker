import type { FeedStore } from "../../data/feed-store.ts";
import type { Airspace } from "../modules/airspace/index.ts";
import type { PollMemory, PollResult } from "../modules/feed/index.ts";

export type HistoryService = {
  /** Call once, before polling starts. */
  restore(): Promise<PollMemory | undefined>;
  /** Turns a poll into a new version, and remembers both. */
  record(result: PollResult): Promise<void>;
};

/** Viewers are served from memory, so a database problem is reported and otherwise ignored. */
export function createHistoryService(deps: {
  source: string;
  airspace: Airspace;
  store: FeedStore;
  warn: (problem: unknown, message: string) => void;
}): HistoryService {
  const { source, airspace, store, warn } = deps;

  async function attempt<T>(message: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      warn(error, message);
      return undefined;
    }
  }

  return {
    async restore() {
      await attempt("The last snapshot could not be restored", async () => {
        const saved = await store.lastSnapshot(source);
        if (saved) airspace.restore(saved);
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
      // Before anything that waits, so viewers never wait for the database.
      const version = await attempt("The positions could not be published", async () =>
        airspace.publish(outcome.positions),
      );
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
