import { PerspectiveCamera } from "three";
import { expect, test } from "vitest";
import { aircraftNear } from "../lib/pick.ts";
import { snapshotOf } from "./aircraft.ts";

const camera = new PerspectiveCamera(50, 800 / 600, 1, 1_000);
camera.position.set(0, 0, 265);
camera.lookAt(0, 0, 0);
const view = { camera, width: 800, height: 600, radius: 100 };
const MIDDLE = [400, 300] as const;

const sky = snapshotOf(
  1_000,
  { icao24: "000001", longitude: 0, groundSpeedKnots: 0 },
  { icao24: "000002", longitude: 3, groundSpeedKnots: 0 },
  { icao24: "000003", longitude: 180, groundSpeedKnots: 0 },
);

test("finds the nearest aircraft, and none if it is too far off", () => {
  expect(aircraftNear(sky, 1_000, view, MIDDLE, 12)).toBe(1);
  expect(aircraftNear(sky, 1_000, view, [417, 300], 12), "3° east is 20 pixels to the right").toBe(2);
  expect(aircraftNear(sky, 1_000, view, [400, 330], 12)).toBeNull();
});

test("never picks one behind the Earth", () => {
  const behind = snapshotOf(1_000, { icao24: "000003", longitude: 180, groundSpeedKnots: 0 });
  expect(aircraftNear(behind, 1_000, view, MIDDLE, 50)).toBeNull();
});

test("looks where an aircraft is now, not where it was", () => {
  const flying = snapshotOf(1_000, { icao24: "000004", headingDegrees: 90, groundSpeedKnots: 1_000 });
  // 600 seconds at 1,000 knots are 309 km, or 2.8°.
  expect(aircraftNear(flying, 1_600, view, MIDDLE, 12)).toBeNull();
  expect(aircraftNear(flying, 1_600, view, [418, 300], 6)).toBe(4);
});

test("leaves out those that don't count, such as the faded ones", () => {
  expect(aircraftNear(sky, 1_000, view, MIDDLE, 30, (i) => i === 1)).toBe(2);
});
