import { expect, test } from "vitest";
import { ageInWords, isStale } from "../lib/age.ts";

test.each([
  [-3, "just now"],
  [59, "just now"],
  [60, "1 min ago"],
  [3_599, "59 min ago"],
  [3_600, "1 h ago"],
  [200_000, "2 days ago"],
])("%i seconds is %s", (seconds, words) => {
  expect(ageInWords(seconds)).toBe(words);
});

test("the normal gap between updates is not stale", () => {
  expect(isStale(2 * 96)).toBe(false);
  expect(isStale(301)).toBe(true);
});
