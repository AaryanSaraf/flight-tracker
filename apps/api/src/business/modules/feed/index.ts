import type { PositionProvider } from "../../../data/position-provider.ts";
import { pollDelaySeconds } from "./poll-delay.ts";
import { createPoller, type Poller, type PollMemory, type PollResult } from "./poller.ts";

export type { PollMemory, PollResult } from "./poller.ts";

const DAY = 86_400;

export type Feed = Poller & {
  source: PositionProvider["name"];
  /** The pace the daily allowance can sustain around the clock. */
  sustainedPolling(): { creditsPerDay: number; creditsPerPoll: number; secondsBetweenPolls: number };
};

export function createFeed(options: {
  provider: PositionProvider;
  onPoll: (result: PollResult) => Promise<void>;
  memory?: PollMemory | undefined;
}): Feed {
  const { name, allowance } = options.provider;
  return {
    ...createPoller(options),
    source: name,
    sustainedPolling: () => ({
      creditsPerDay: allowance.creditsPerDay,
      creditsPerPoll: allowance.creditsPerPoll,
      secondsBetweenPolls: pollDelaySeconds({
        ...allowance,
        creditsLeft: allowance.creditsPerDay,
        secondsUntilRefill: DAY,
      }),
    }),
  };
}
