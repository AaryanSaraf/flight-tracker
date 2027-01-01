import { type PositionProvider, type Positions, RateLimitedError } from "../../../data/position-provider.ts";
import { pollDelaySeconds } from "./poll-delay.ts";

const DAY = 86_400_000;
/** With no viewer for this long, polling stops. */
const WATCHED_FOR = 5 * 60_000;
const POLL_TIMEOUT = 30_000;
const FIRST_RETRY = 10_000;
/** After many failures in a row, this is how rarely we still try. */
const LONGEST_RETRY = 10 * 60_000;
/** With no credits to spare we still look this often, in case they came back earlier than expected. */
const LONGEST_WAIT = 60 * 60_000;

export type PollResult = {
  /** Unix milliseconds. */
  startedAt: number;
  durationMs: number;
  /** Our best count after this poll: the provider's if it told us, otherwise our own. */
  creditsLeft: number;
  /** When we expect the credits back, in Unix milliseconds. */
  refillAt: number;
  /** Set if the provider told us to wait, in Unix milliseconds. */
  refusedUntil: number | null;
  /** What came back, or why nothing did. */
  outcome: { positions: Positions } | { error: string };
};

/** What the last run of this process knew, so a restart can't spend credits twice. */
export type PollMemory = {
  lastPollAt: number;
  creditsLeft: number;
  refillAt: number | null;
  refusedUntil: number | null;
};

export type Poller = {
  /** Someone is watching. Starts polling if it had stopped, but never makes it faster. */
  wake(): void;
  /** Unix milliseconds. Null while nobody is watching. */
  nextPollAt(): number | null;
  /** Gives up on a poll that is under way, and waits until it has been reported. It may have cost credits. */
  stop(): Promise<void>;
};

/** The only code that asks a provider for positions. Its pace depends on the allowance, never on the viewers. */
export function createPoller(options: {
  provider: PositionProvider;
  onPoll: (result: PollResult) => Promise<void>;
  memory?: PollMemory | undefined;
  random?: () => number;
}): Poller {
  const { provider, onPoll, memory, random = Math.random } = options;
  const { allowance } = provider;

  let creditsLeft = memory?.creditsLeft ?? allowance.creditsPerDay;
  let lastPollAt = memory?.lastPollAt ?? Number.NEGATIVE_INFINITY;
  // OpenSky says credits refill daily, but not when. Midnight UTC is a first guess, corrected in poll().
  let refillAt = memory?.refillAt ?? (Math.floor((memory?.lastPollAt ?? Date.now()) / DAY) + 1) * DAY;
  let failures = 0;
  let retryAt = Number.NEGATIVE_INFINITY;
  let refusedUntil = memory?.refusedUntil ?? null;
  let watchedAt = Number.NEGATIVE_INFINITY;
  let timer: NodeJS.Timeout | undefined;
  let polling: AbortController | undefined;
  let plannedAt: number | null = null;
  let stopped = false;
  const unfinished = new Set<Promise<void>>();

  function refillIfDue() {
    if (Date.now() < refillAt) return;
    creditsLeft = allowance.creditsPerDay;
    while (refillAt <= Date.now()) refillAt += DAY;
  }

  function earliestPollAt(): number {
    if (refusedUntil !== null) return refusedUntil;
    const now = Date.now();
    const delay = pollDelaySeconds({
      ...allowance,
      creditsLeft,
      secondsUntilRefill: (refillAt - now) / 1_000,
    });
    return Math.max(lastPollAt + Math.min(delay * 1_000, LONGEST_WAIT), retryAt);
  }

  function plan() {
    refillIfDue();
    const now = Date.now();
    plannedAt = Math.max(now, earliestPollAt());
    // Waking at the refill at the latest, because more credits may allow an earlier poll.
    timer = setTimeout(onTimer, Math.min(plannedAt, refillAt) - now);
  }

  function onTimer() {
    timer = undefined;
    if (Date.now() - watchedAt > WATCHED_FOR) {
      plannedAt = null;
      return;
    }
    refillIfDue();
    if (Date.now() < earliestPollAt()) {
      plan();
      return;
    }
    const work = poll().finally(() => unfinished.delete(work));
    unfinished.add(work);
  }

  async function poll() {
    const startedAt = Date.now();
    lastPollAt = startedAt;
    refusedUntil = null;
    // Counted before asking: a request that fails on the way back may still have been charged.
    creditsLeft = Math.max(0, creditsLeft - allowance.creditsPerPoll);
    const abort = new AbortController();
    polling = abort;
    const timeout = setTimeout(() => abort.abort(new Error("The provider took too long")), POLL_TIMEOUT);

    let outcome: PollResult["outcome"];
    try {
      const positions = await Promise.race([
        provider.fetchPositions(abort.signal),
        rejectWhenAborted(abort.signal),
      ]);
      if (positions.creditsLeft !== null) {
        // A jump means the refill has just happened, so the next one is a day from now. A small difference
        // only means that a failed poll wasn't charged.
        if (positions.creditsLeft - creditsLeft > allowance.reservedCredits) refillAt = startedAt + DAY;
        creditsLeft = positions.creditsLeft;
      }
      failures = 0;
      retryAt = Number.NEGATIVE_INFINITY;
      outcome = { positions };
    } catch (error) {
      const wait = Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** failures) * (0.5 + random() / 2);
      failures++;
      if (error instanceof RateLimitedError) {
        // Says nothing about our credits: it can also mean "slow down for a minute". The next answer tells us.
        refusedUntil = Date.now() + Math.max(wait, error.retryAfterSeconds * 1_000);
      } else {
        retryAt = Date.now() + wait;
      }
      outcome = { error: error instanceof Error ? error.message : String(error) };
    }
    clearTimeout(timeout);
    polling = undefined;
    // Planned first, so whoever hears about this poll can already ask when the next one is.
    if (!stopped) plan();
    await onPoll({
      startedAt,
      durationMs: Date.now() - startedAt,
      creditsLeft,
      refillAt,
      refusedUntil,
      outcome,
    });
  }

  return {
    wake() {
      watchedAt = Date.now();
      if (!stopped && !timer && !polling) plan();
    },
    nextPollAt: () => plannedAt,
    async stop() {
      stopped = true;
      plannedAt = null;
      clearTimeout(timer);
      polling?.abort(new Error("Stopped before the provider answered"));
      await Promise.all(unfinished);
    },
  };
}

/** Lets us move on even if a provider ignores the signal. */
function rejectWhenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}
