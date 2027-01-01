import type { Live } from "@flight-tracker/contracts";
import type { Airspace, SharedFile } from "../modules/airspace/index.ts";
import type { Feed } from "../modules/feed/index.ts";

/** How long a poll takes to become a version. OpenSky's answer alone takes about a second. */
const POLL_SECONDS = 2;

export type LiveService = {
  /** Tells the feed that someone is watching. Null until the first picture arrives. */
  current(): Live | null;
  world(version: number): SharedFile | null;
  callsigns(version: number): SharedFile | null;
};

export function createLiveService(deps: { feed: Feed; airspace: Airspace }): LiveService {
  const { feed, airspace } = deps;
  return {
    current() {
      feed.wake();
      const version = airspace.current();
      if (!version) return null;
      const now = Date.now();
      // A poll that is already under way was planned in the past.
      const nextPollAt = Math.max(now, feed.nextPollAt() ?? now);
      return {
        version: version.version,
        observedAt: version.observedAt,
        nextUpdateAt: Math.ceil(nextPollAt / 1_000) + POLL_SECONDS,
        source: feed.source,
      };
    },
    world: (version) => airspace.find(version)?.worldFile ?? null,
    callsigns: (version) => airspace.find(version)?.callsignFile ?? null,
  };
}
