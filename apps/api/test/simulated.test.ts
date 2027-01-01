import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ReportedAircraft } from "../src/data/position-provider.ts";
import { createSimulated } from "../src/data/providers/simulated.ts";

const START = Date.UTC(2027, 0, 1, 12);
const never = new AbortController().signal;

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

async function aircraft(options: { seed?: number; count?: number } = {}): Promise<ReportedAircraft[]> {
  return (await createSimulated(options).fetchPositions(never)).aircraft;
}

test("the same seed and time give the same aircraft", async () => {
  expect(await aircraft({ seed: 3 })).toEqual(await aircraft({ seed: 3 }));
  expect(await aircraft({ seed: 3 })).not.toEqual(await aircraft({ seed: 4 }));
});

test("aircraft really fly at the speed and heading they report", async () => {
  const before = await aircraft();
  vi.advanceTimersByTime(60_000);
  const after = await aircraft();

  let compared = 0;
  before.forEach((was, i) => {
    const is = after[i];
    if (!is || was.onGround || is.onGround || Math.abs(was.latitude) > 75) return;
    if (Math.abs(was.longitude - is.longitude) > 180) return; // crossed the date line
    const north = (is.latitude - was.latitude) * 60;
    const east = (is.longitude - was.longitude) * 60 * Math.cos((was.latitude * Math.PI) / 180);
    expect(Math.hypot(north, east)).toBeCloseTo(was.groundSpeedKnots / 60, 0);
    const flown = (Math.atan2(east, north) * 180) / Math.PI;
    const turned = Math.abs(((flown - was.headingDegrees + 540) % 360) - 180);
    expect(turned).toBeLessThan(2);
    compared++;
  });
  expect(compared).toBeGreaterThan(3_000);
});

test("looks like real traffic: possible values, some on the ground, a few without a callsign", async () => {
  const all = await aircraft();
  expect(new Set(all.map((one) => one.icao24)).size).toBe(5_000);
  for (const one of all) {
    expect(one.icao24).toMatch(/^[0-9a-f]{6}$/);
    expect(Math.abs(one.latitude)).toBeLessThanOrEqual(90);
    expect(Math.abs(one.longitude)).toBeLessThanOrEqual(180);
    expect(one.altitudeFeet ?? 0).toBeGreaterThanOrEqual(0);
    expect(one.altitudeFeet ?? 0).toBeLessThanOrEqual(40_000);
  }
  const share = (matches: (one: ReportedAircraft) => boolean) => all.filter(matches).length / all.length;
  expect(share((one) => one.onGround)).toBeGreaterThan(0.02);
  expect(share((one) => one.onGround)).toBeLessThan(0.3);
  expect(share((one) => one.callsign === "")).toBeGreaterThan(0.005);
  expect(share((one) => one.callsign === "")).toBeLessThan(0.05);
});
