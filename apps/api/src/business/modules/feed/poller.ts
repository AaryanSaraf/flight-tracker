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
  /** What came back, or why nothing did. */
  outcome: { positions: Positions } | { error: string };
};

/** What the last run of this process knew, so a restart can't spend credits twice. */
export type PollMemory = { lastPollAt: number; creditsLeft: number };

export type Poller = {
  /** Someone is watching. Starts polling if it had stopped, but never makes it faster. */
  wake(): void;
  /** Unix milliseconds. Null while nobody is watching. */
  nextPollAt(): number | null;
  stop(): void;
};

/** The only code that asks a provider for positions. Its pace depends on the allowance, never on the viewers. */
export function createPoller(options: {
  provider: PositionProvider;
  onPoll: (result: PollResult) => void;
  memory?: PollMemory | undefined;
  random?: () => number;
}): Poller {
  const { provider, onPoll, memory, random = Math.random } = options;
  const { allowance } = provider;

  let creditsLeft = memory?.creditsLeft ?? allowance.creditsPerDay;
  let lastPollAt = memory?.lastPollAt ?? Number.NEGATIVE_INFINITY;
  // OpenSky says credits refill daily, but not when. Midnight UTC is a first guess, corrected in poll().
  let refillAt = (Math.floor((memory?.lastPollAt ?? Date.now()) / DAY) + 1) * DAY;
  let failures = 0;
  let retryAt = Number.NEGATIVE_INFINITY;
  let refusedUntil: number | undefined;
  let watchedAt = Number.NEGATIVE_INFINITY;
  let timer: NodeJS.Timeout | undefined;
  let polling: AbortController | undefined;
  let plannedAt: number | null = null;
  let stopped = false;

  function refillIfDue() {
    if (Date.now() < refillAt) return;
    creditsLeft = allowance.creditsPerDay;
    while (refillAt <= Date.now()) refillAt += DAY;
  }

  function earliestPollAt(): number {
    if (refusedUntil !== undefined) return refusedUntil;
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
    if (Date.now() < earliestPollAt()) plan();
    else void poll();
  }

  async function poll() {
    const startedAt = Date.now();
    lastPollAt = startedAt;
    refusedUntil = undefined;
    // Counted before asking: a request that fails on the way back may still have been charged.
    creditsLeft = Math.max(0, creditsLeft - allowance.creditsPerPoll);
    const abort = new AbortController();
    polling = abort;
    const timeout = setTimeout(() => abort.abort(new Error("The provider took too long")), POLL_TIMEOUT);

    let outcome: PollResult["outcome"];
    try {
      const positions = await provider.fetchPositions(abort.signal);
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
      if (error instanceof RateLimitedError) {
        creditsLeft = 0;
        refusedUntil = Date.now() + Math.max(FIRST_RETRY, error.retryAfterSeconds * 1_000);
        refillAt = refusedUntil;
      } else {
        const wait = Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** failures);
        failures++;
        retryAt = Date.now() + wait * (0.5 + random() / 2);
      }
      outcome = { error: error instanceof Error ? error.message : String(error) };
    }
    clearTimeout(timeout);
    polling = undefined;
    if (stopped) return;
    // Planned first, so whoever hears about this poll can already ask when the next one is.
    plan();
    onPoll({ startedAt, durationMs: Date.now() - startedAt, creditsLeft, outcome });
  }

  return {
    wake() {
      watchedAt = Date.now();
      if (!stopped && !timer && !polling) plan();
    },
    nextPollAt: () => plannedAt,
    stop() {
      stopped = true;
      plannedAt = null;
      clearTimeout(timer);
      polling?.abort();
    },
  };
}
