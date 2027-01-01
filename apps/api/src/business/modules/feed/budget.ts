import type { PollState } from "../../../data/feed-store.ts";
import { type Allowance, type Positions, RateLimitedError } from "../../../data/position-provider.ts";
import { pollDelaySeconds } from "./poll-delay.ts";

const DAY = 86_400_000;
export const POLL_TIMEOUT = 30_000;
/** Longer than a poll can take. If a copy of the API vanishes during one, another tries again after this. */
const CLAIM = POLL_TIMEOUT + 5_000;
const FIRST_RETRY = 10_000;
/** After many failures in a row, this is how rarely we still try. */
const LONGEST_RETRY = 10 * 60_000;
/** With no credits to spare we still look this often, in case they came back earlier than expected. */
const LONGEST_WAIT = 60 * 60_000;

/** The rules for spending an allowance. They only work out the next state, and never wait or ask anyone. */

export function firstState(allowance: Allowance, now: number): PollState {
  return {
    revision: 0,
    lastPollAt: null,
    creditsLeft: allowance.creditsPerDay,
    // OpenSky says credits refill daily, but not when. Midnight UTC is a first guess, corrected by `answered`.
    refillAt: (Math.floor(now / DAY) + 1) * DAY,
    failures: 0,
    retryAt: null,
    refusedUntil: null,
    busyUntil: null,
    spareSavedAt: null,
  };
}

export function refilled(state: PollState, allowance: Allowance, now: number): PollState {
  if (now < state.refillAt) return state;
  let { refillAt } = state;
  while (refillAt <= now) refillAt += DAY;
  return { ...state, creditsLeft: allowance.creditsPerDay, refillAt };
}

/** Never earlier than `now`. */
export function nextPollAt(before: PollState, allowance: Allowance, now: number): number {
  const state = refilled(before, allowance, now);
  if (state.busyUntil !== null && state.busyUntil > now) return state.busyUntil;
  if (state.refusedUntil !== null) return Math.max(now, state.refusedUntil);
  const delay = pollDelaySeconds({
    ...allowance,
    creditsLeft: state.creditsLeft,
    secondsUntilRefill: (state.refillAt - now) / 1_000,
  });
  const paced = (state.lastPollAt ?? Number.NEGATIVE_INFINITY) + Math.min(delay * 1_000, LONGEST_WAIT);
  // The refill at the latest, because more credits may allow an earlier poll.
  return Math.max(now, Math.min(Math.max(paced, state.retryAt ?? 0), state.refillAt));
}

/** Counted before asking: a request that fails on the way back may still have been charged. */
export function claimed(before: PollState, allowance: Allowance, now: number): PollState {
  const state = refilled(before, allowance, now);
  return {
    ...state,
    lastPollAt: now,
    creditsLeft: Math.max(0, state.creditsLeft - allowance.creditsPerPoll),
    refusedUntil: null,
    busyUntil: now + CLAIM,
  };
}

export function answered(state: PollState, { creditsLeft }: Positions, allowance: Allowance): PollState {
  const next = { ...state, failures: 0, retryAt: null, busyUntil: null };
  if (creditsLeft === null) return next;
  // A jump means the refill has just happened, so the next one is a day from now. A small difference only
  // means that a failed poll wasn't charged.
  const refilledNow = creditsLeft - state.creditsLeft > allowance.reservedCredits;
  const refillAt = refilledNow ? (state.lastPollAt ?? 0) + DAY : state.refillAt;
  return { ...next, creditsLeft, refillAt };
}

/** `random` is from 0 to 1. */
export function failed(state: PollState, error: unknown, now: number, random: number): PollState {
  const wait = Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** state.failures) * (0.5 + random / 2);
  const next = { ...state, failures: state.failures + 1, busyUntil: null };
  // Says nothing about our credits: it can also mean "slow down for a minute". The next answer tells us.
  if (error instanceof RateLimitedError)
    return { ...next, refusedUntil: now + Math.max(wait, error.retryAfterSeconds * 1_000) };
  return { ...next, retryAt: now + wait };
}
