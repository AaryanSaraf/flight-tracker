import type { FeedStore, PollState, SavedPoll } from "../../../data/feed-store.ts";
import type { PositionProvider, Positions } from "../../../data/position-provider.ts";
import { answered, claimed, failed, firstState, nextPollAt, POLL_TIMEOUT } from "./budget.ts";
import { pollDelaySeconds } from "./poll-delay.ts";

const DAY = 86_400;

export type PollResult = Omit<SavedPoll, "aircraft" | "error"> & {
  /** What came back, or why nothing did. */
  outcome: { positions: Positions } | { error: string };
  /** What to save once the picture is. Until then everyone sees that a poll is under way. */
  state: PollState;
};

/** The only code that asks a provider for positions. Its pace depends on the allowance, never on the viewers. */
export type Feed = {
  source: PositionProvider["name"];
  /** Unix milliseconds, and never in the past. Null while a poll is under way. */
  nextPollAt(state: PollState | null): number | null;
  /** Polls if it is time to. Null if it isn't, or if another copy of the API was first. */
  poll(state: PollState | null): Promise<PollResult | null>;
  /** The pace the daily allowance can sustain around the clock. */
  sustainedPolling(): { creditsPerDay: number; creditsPerPoll: number; secondsBetweenPolls: number };
};

export function createFeed(options: {
  provider: PositionProvider;
  store: Pick<FeedStore, "change">;
  random?: () => number;
}): Feed {
  const { provider, store, random = Math.random } = options;
  const { name, allowance } = provider;

  async function ask(): Promise<Positions> {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(new Error("The provider took too long")), POLL_TIMEOUT);
    try {
      return await Promise.race([provider.fetchPositions(abort.signal), rejectWhenAborted(abort.signal)]);
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    source: name,

    nextPollAt(state) {
      const now = Date.now();
      if (state?.busyUntil && state.busyUntil > now) return null;
      return nextPollAt(state ?? firstState(allowance, now), allowance, now);
    },

    async poll(seen) {
      const startedAt = Date.now();
      const before = seen ?? firstState(allowance, startedAt);
      if (nextPollAt(before, allowance, startedAt) > startedAt) return null;
      // Looking and then polling would let every copy that looks at the same moment poll.
      const claim = await store.change(name, claimed(before, allowance, startedAt));
      if (!claim) return null;

      let outcome: PollResult["outcome"];
      let state: PollState;
      try {
        const positions = await ask();
        outcome = { positions };
        state = answered(claim, positions, allowance);
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
        state = failed(claim, error, Date.now(), random());
      }
      const durationMs = Date.now() - startedAt;
      return { startedAt, durationMs, creditsLeft: state.creditsLeft, outcome, state };
    },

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

/** Lets us move on even if a provider ignores the signal. */
function rejectWhenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}
