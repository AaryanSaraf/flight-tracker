import { expect, test } from "vitest";
import { type SpinConditions, spinRate } from "../lib/spin.ts";

const LEFT_ALONE: SpinConditions = { speed: "normal", idleSeconds: 60, distance: 265, openingDistance: 265 };
const secondsPerTurn = (changes: Partial<SpinConditions>) =>
  (2 * Math.PI) / spinRate({ ...LEFT_ALONE, ...changes });

test.each([
  ["left alone", {}, 180],
  ["on arrival", { idleSeconds: Number.POSITIVE_INFINITY }, 180],
  ["slow", { speed: "slow" }, 360],
  ["fast", { speed: "fast" }, 60],
  ["zoomed out", { distance: 400 }, 180],
  ["back at the opening zoom, a hair off", { distance: 264 }, 180],
  ["switched off", { speed: "off" }, Number.POSITIVE_INFINITY],
  ["held", { idleSeconds: Number.NEGATIVE_INFINITY }, Number.POSITIVE_INFINITY],
  ["just touched", { idleSeconds: 9.9 }, Number.POSITIVE_INFINITY],
  ["zoomed in", { distance: 200 }, Number.POSITIVE_INFINITY],
] as const)("%s: seconds per turn", (_, changes, seconds) => {
  expect(secondsPerTurn(changes)).toBeCloseTo(seconds);
});
