import { expect, test } from "vitest";
import { type SpinConditions, spinRate, spinSpeed } from "../lib/spin.ts";

const LEFT_ALONE: SpinConditions = { speed: "normal", idleSeconds: 60, share: 1 };
const secondsPerTurn = (changes: Partial<SpinConditions>) =>
  (2 * Math.PI) / spinRate({ ...LEFT_ALONE, ...changes });

test.each([
  ["left alone", {}, 90],
  ["on arrival", { idleSeconds: Number.POSITIVE_INFINITY }, 90],
  ["slow", { speed: "slow" }, 180],
  ["fast", { speed: "fast" }, 30],
  ["zoomed in", { share: 0.25 }, 360],
  ["a moment after a touch", { idleSeconds: 1 }, 90],
  ["switched off", { speed: "off" }, Number.POSITIVE_INFINITY],
  ["held", { idleSeconds: Number.NEGATIVE_INFINITY }, Number.POSITIVE_INFINITY],
  ["just touched", { idleSeconds: 0.9 }, Number.POSITIVE_INFINITY],
] as const)("%s: seconds per turn", (_, changes, seconds) => {
  expect(secondsPerTurn(changes)).toBeCloseTo(seconds);
});

test.each([
  ["nobody picked one", null, {}, "normal"],
  ["a flight is chosen", null, { following: true }, "off"],
  ["the device asks for less motion", null, { reducedMotion: true }, "off"],
  ["the visitor picked fast, and chose a flight", "fast", { following: true }, "fast"],
  ["the visitor picked off", "off", {}, "off"],
  ["the visitor picked normal, whatever the device asks", "normal", { reducedMotion: true }, "normal"],
] as const)("the speed when %s", (_, picked, changes, speed) => {
  expect(spinSpeed(picked, { following: false, reducedMotion: false, ...changes })).toBe(speed);
});
