import { pollDelaySeconds } from "./poll-delay.ts";

/** OpenSky's documented limits for a standard account. A global snapshot costs 4 credits. */
const OPENSKY = { creditsPerDay: 4_000, creditsPerPoll: 4, reservedCredits: 400, minSeconds: 5 };
const DAY = 86_400;

export type Feed = {
  /** The pace the daily allowance can sustain around the clock. */
  sustainedPolling(): { creditsPerDay: number; creditsPerPoll: number; secondsBetweenPolls: number };
};

export function createFeed(): Feed {
  return {
    sustainedPolling: () => ({
      creditsPerDay: OPENSKY.creditsPerDay,
      creditsPerPoll: OPENSKY.creditsPerPoll,
      secondsBetweenPolls: pollDelaySeconds({
        creditsLeft: OPENSKY.creditsPerDay,
        secondsUntilRefill: DAY,
        creditsPerPoll: OPENSKY.creditsPerPoll,
        reservedCredits: OPENSKY.reservedCredits,
        minSeconds: OPENSKY.minSeconds,
      }),
    }),
  };
}
