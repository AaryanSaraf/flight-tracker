import type { Airport } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { kilometresBetween, pointAt, shortestWay } from "../lib/great-circle.ts";
import { inHours, progressOf } from "../lib/progress.ts";
import { AIRLINER } from "./aircraft.ts";

const place = (latitude: number, longitude: number) => ({ latitude, longitude }) as Airport;
const [DUBAI, SYDNEY] = [place(25.25, 55.36), place(-33.95, 151.18)];

test("measures the shortest way over the ground", () => {
  expect(kilometresBetween(pointAt(DUBAI), pointAt(SYDNEY))).toBeCloseTo(12_040, -2);
});

test("follows it in small steps, also across the date line and over the pole", () => {
  for (const [from, to] of [
    [place(-37, 175), place(34, -118)],
    [place(70, 0), place(70, 179)],
  ] as const) {
    const way = shortestWay(pointAt(from), pointAt(to));
    const steps = way.slice(1).map((point, i) => kilometresBetween(way[i] ?? point, point));
    expect(Math.max(...steps)).toBeLessThan(0.02 * 6_371 + 1);
    expect(steps.reduce((sum, step) => sum + step)).toBeCloseTo(
      kilometresBetween(pointAt(from), pointAt(to)),
      0,
    );
    expect(way.every((point) => Math.abs(Math.hypot(...point) - 1) < 1e-9)).toBe(true);
  }
});

test("a way from a place to itself has no way", () => {
  expect(shortestWay(pointAt(DUBAI), pointAt(DUBAI))).toHaveLength(2);
});

test("says how far along a flight is, and estimates the rest", () => {
  const start = progressOf({ ...AIRLINER, ...DUBAI, groundSpeedKnots: 500 }, DUBAI, SYDNEY);
  expect(start.share).toBeCloseTo(0);
  expect(start.minutesLeft).toBeCloseTo(780, -1);
  expect(progressOf({ ...AIRLINER, ...SYDNEY, groundSpeedKnots: 140 }, DUBAI, SYDNEY)).toEqual({
    share: 1,
    minutesLeft: null,
  });
});

test("writes times the way people say them", () => {
  expect([0, 59, 60, 357].map(inHours)).toEqual(["0 min", "59 min", "1 h 0 min", "5 h 57 min"]);
});
