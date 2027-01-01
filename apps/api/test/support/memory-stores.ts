import type { FeedStore, PollState, SavedPoll, SavedVersion } from "../../src/data/feed-store.ts";
import type { Path, TrackStore } from "../../src/data/track-store.ts";

/** Behaves like the tables, without a database. Several APIs can share one, like the copies online do. */
export function createMemoryFeedStore(first?: PollState) {
  const versions: SavedVersion[] = [];
  const polls: SavedPoll[] = [];
  let state = first ?? null;
  const store: FeedStore = {
    async newest() {
      const [last] = versions;
      return { version: last ? { observedAt: last.observedAt, flying: last.flying } : null, poll: state };
    },
    async change(_source, next) {
      if (next.revision !== (state?.revision ?? 0)) return null;
      state = { ...next, revision: next.revision + 1 };
      return state;
    },
    savePoll: async (_source, poll) => void polls.push(poll),
    saveVersion: async (_source, version) => void versions.unshift(version),
    version: async (_source, observedAt) => versions.find((one) => one.observedAt === observedAt) ?? null,
  };
  return { ...store, polls, versions };
}

/** Keeps every point. Which ones are worth keeping is decided in SQL, and tested there. */
export function createMemoryTrackStore(): TrackStore {
  const paths = new Map<string, Path>();
  return {
    async add(_source, _now, seen) {
      for (const { icao24, latitude, longitude } of seen)
        paths.set(icao24, [...(paths.get(icao24) ?? []), [latitude, longitude]]);
    },
    find: async (_source, icao24) => paths.get(icao24) ?? null,
  };
}
