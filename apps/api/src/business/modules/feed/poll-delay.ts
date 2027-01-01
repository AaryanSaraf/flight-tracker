export type PollBudget = {
  creditsLeft: number;
  secondsUntilRefill: number;
  creditsPerPoll: number;
  /** Share of the remaining credits to hold back for retries and restarts, from 0 to 1. */
  reserve: number;
  /** Polling faster than the provider updates its data buys nothing. */
  minSeconds: number;
};

/**
 * Spreads the credits that are left over the time that is left.
 *
 * Because it uses what remains rather than a fixed rate, it corrects itself: hours with nobody
 * watching leave credits behind, and the next viewer gets faster updates.
 */
export function pollDelaySeconds(budget: PollBudget): number {
  const spendable = budget.creditsLeft * (1 - budget.reserve);
  const polls = Math.floor(spendable / budget.creditsPerPoll);
  if (polls < 1) return Math.max(budget.minSeconds, budget.secondsUntilRefill);
  return Math.max(budget.minSeconds, budget.secondsUntilRefill / polls);
}
