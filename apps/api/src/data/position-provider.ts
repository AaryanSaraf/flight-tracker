import type { Live, SnapshotAircraft } from "@flight-tracker/contracts";

export type ReportedAircraft = SnapshotAircraft & {
  /** Without padding. Empty when the aircraft doesn't send one. */
  callsign: string;
};

export type Positions = {
  /** When the provider took this picture, in Unix seconds by the provider's clock. */
  observedAt: number;
  /** Only aircraft with a known position, each address once. */
  aircraft: ReportedAircraft[];
  /** What the provider says is left of today's allowance. Null when it doesn't say. */
  creditsLeft: number | null;
};

/** What a provider lets us spend. The feed turns this into a pace. */
export type Allowance = {
  creditsPerDay: number;
  creditsPerPoll: number;
  /** Held back for retries and restarts. */
  reservedCredits: number;
  /** Polling faster than the provider updates its data buys nothing. */
  minSeconds: number;
};

/** Every source of aircraft positions looks like this, so the rest of the API can't tell them apart. */
export type PositionProvider = {
  name: Live["source"];
  allowance: Allowance;
  /** Throws RateLimitedError when the allowance is used up, and any other Error for everything else. */
  fetchPositions(signal: AbortSignal): Promise<Positions>;
};

export class RateLimitedError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(`The provider's allowance is used up for another ${retryAfterSeconds} seconds`);
    this.name = "RateLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
