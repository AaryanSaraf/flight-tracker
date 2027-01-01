import { describe, expect, test } from "vitest";
import { pollDelaySeconds } from "../src/business/modules/feed/poll-delay.ts";

const DAY = 86_400;
const openSky = {
  creditsLeft: 4_000,
  secondsUntilRefill: DAY,
  creditsPerPoll: 4,
  reservedCredits: 400,
  minSeconds: 5,
};

describe("pollDelaySeconds", () => {
  test("a full day's credits sustain one global poll every 96 seconds", () => {
    expect(pollDelaySeconds(openSky)).toBe(96);
  });

  test("polling all day leaves the reserve untouched", () => {
    let { creditsLeft } = openSky;
    for (let now = 0; now < DAY; ) {
      creditsLeft -= openSky.creditsPerPoll;
      now += pollDelaySeconds({ ...openSky, creditsLeft, secondsUntilRefill: DAY - now });
    }
    expect(creditsLeft).toBeGreaterThanOrEqual(openSky.reservedCredits);
  });

  test("speeds up when idle hours left credits unspent", () => {
    expect(pollDelaySeconds({ ...openSky, secondsUntilRefill: 4 * 3_600 })).toBe(16);
  });

  test("never polls faster than the provider updates", () => {
    expect(pollDelaySeconds({ ...openSky, secondsUntilRefill: 60 })).toBe(5);
  });

  test("waits for the refill when the credits can't pay for another poll", () => {
    expect(pollDelaySeconds({ ...openSky, creditsLeft: 4, secondsUntilRefill: 1_200 })).toBe(1_200);
  });
});
