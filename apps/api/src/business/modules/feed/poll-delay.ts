export type PollBudget = {
  creditsLeft: number;
  secondsUntilRefill: number;
  creditsPerPoll: number;
  /**
   * Credits to hold back for retries and restarts. A fixed number, because a share of what is left
   * shrinks with every poll, and by midnight the whole reserve would be spent.
   */
  reservedCredits: number;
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
  const spendable = budget.creditsLeft - budget.reservedCredits;
  const polls = Math.floor(spendable / budget.creditsPerPoll);
  if (polls < 1) return Math.max(budget.minSeconds, budget.secondsUntilRefill);
  return Math.max(budget.minSeconds, budget.secondsUntilRefill / polls);
}
