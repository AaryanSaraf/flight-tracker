import type { Live, Spare } from "@flight-tracker/contracts";
import type { Newest, SavedVersion } from "../../data/feed-store.ts";
import type { SpareStore } from "../../data/spare-store.ts";
import type { Airspace } from "../modules/airspace/index.ts";
import type { Feed } from "../modules/feed/index.ts";

/** How long a poll takes to become a version. OpenSky's answer alone takes about a second. */
const POLL_SECONDS = 2;

export type LiveService = {
  /** Also tells `watched` what was seen. Null until the first picture arrives. */
  current(): Promise<Live | null>;
  /** The files of one picture. Null if there is no such version. */
  version(version: number): Promise<SavedVersion | null>;
  /** An older picture, for when the database can't be reached. */
  spare(): Promise<Spare | null>;
};

export function createLiveService(deps: {
  feed: Feed;
  airspace: Airspace;
  spares: Pick<SpareStore, "read">;
  /** Somebody is watching, which is the only reason to poll. */
  watched: (seen: Newest) => void;
}): LiveService {
  const { feed, airspace, spares, watched } = deps;
  return {
    async current() {
      const seen = await airspace.newest();
      watched(seen);
      if (!seen.version) return null;
      const now = Date.now();
      const nextPollAt = feed.nextPollAt(seen.poll) ?? now;
      const { observedAt } = seen.version;
      // Nobody polls until somebody asks, so if it is time for one, this question has just started it.
      const nextUpdateAt = nextPollAt > now ? nextPollAt : now + POLL_SECONDS * 1_000;
      return {
        version: observedAt,
        observedAt,
        answeredAt: now / 1_000,
        nextUpdateAt: Math.ceil(nextUpdateAt / 1_000),
        source: feed.source,
      };
    },
    version: airspace.version,
    spare: () => spares.read(feed.source),
  };
}
