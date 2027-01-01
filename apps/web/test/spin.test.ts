import { expect, test } from "vitest";
import { type SpinConditions, spinRate } from "../lib/spin.ts";

const LEFT_ALONE: SpinConditions = {
  speed: "normal",
  idleSeconds: 60,
  distance: 265,
  openingDistance: 265,
  busy: false,
};
const secondsPerTurn = (changes: Partial<SpinConditions>) =>
  (2 * Math.PI) / spinRate({ ...LEFT_ALONE, ...changes });

test.each([
  ["left alone", {}, 90],
  ["on arrival", { idleSeconds: Number.POSITIVE_INFINITY }, 90],
  ["slow", { speed: "slow" }, 180],
  ["fast", { speed: "fast" }, 30],
  ["zoomed out", { distance: 400 }, 90],
  ["back at the opening zoom, a hair off", { distance: 264 }, 90],
  ["switched off", { speed: "off" }, Number.POSITIVE_INFINITY],
  ["held", { idleSeconds: Number.NEGATIVE_INFINITY }, Number.POSITIVE_INFINITY],
  ["just touched", { idleSeconds: 9.9 }, Number.POSITIVE_INFINITY],
  ["zoomed in", { distance: 200 }, Number.POSITIVE_INFINITY],
  ["an aircraft is selected", { busy: true }, Number.POSITIVE_INFINITY],
] as const)("%s: seconds per turn", (_, changes, seconds) => {
  expect(secondsPerTurn(changes)).toBeCloseTo(seconds);
});
