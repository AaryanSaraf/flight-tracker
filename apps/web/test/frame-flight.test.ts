import { PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vitest";
import { frameFlight, type Look } from "../lib/frame-flight.ts";
import { pointAt } from "../lib/great-circle.ts";

const place = (latitude: number, longitude: number) => pointAt({ latitude, longitude });
const [NASHVILLE, NEW_ORLEANS] = [place(36.1, -86.7), place(30, -90.3)];
const [LONDON, NEW_YORK] = [place(51.5, -0.5), place(40.6, -73.8)];
const [DUBAI, SYDNEY] = [place(25.3, 55.4), place(-34, 151.2)];

/** How far from the middle of the screen a place is, where 1 is the edge. Infinite behind the horizon. */
function onScreen({ above, distance }: Look, [x, y, z]: readonly [number, number, number], aspect: number) {
  const camera = new PerspectiveCamera(50, aspect, 0.01, 10);
  camera.position.set(...above).multiplyScalar(distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const point = new Vector3(x, y, z);
  if (point.dot(camera.position) < 1) return Number.POSITIVE_INFINITY;
  point.project(camera);
  return Math.max(Math.abs(point.x), Math.abs(point.y));
}

test.each([
  ["a wide screen", 1.5],
  ["a phone", 0.8],
])("a flight and both of its airports are in view on %s", (_, aspect) => {
  const here = place(48, -30);
  const look = frameFlight(here, [LONDON, NEW_YORK], { fovDegrees: 50, aspect });
  for (const point of [here, LONDON, NEW_YORK]) expect(onScreen(look, point, aspect)).toBeLessThan(0.85);
});

test("a short route is not looked at from closer than the limit", () => {
  const view = { fovDegrees: 50, aspect: 1.5 };
  const look = frameFlight(place(33, -88.5), [NASHVILLE, NEW_ORLEANS], view);
  expect(look.distance).toBe(1.45);
});

test.each([
  ["at its start", DUBAI],
  ["half way", place(-3, 104)],
  ["at its end", SYDNEY],
])("a flight %s of a route too long to see at once stays in view", (_, here) => {
  const look = frameFlight(here, [DUBAI, SYDNEY], { fovDegrees: 50, aspect: 1.5 });
  expect(look.distance).toBe(2.25);
  expect(onScreen(look, here, 1.5)).toBeLessThan(0.85);
});

test("without a route, or with one that has no middle, the flight is in the middle", () => {
  const view = { fovDegrees: 50, aspect: 1.5 };
  expect(frameFlight(LONDON, null, view)).toEqual({ above: LONDON, distance: 1.45 });
  const { above } = frameFlight(place(0, 90), [place(0, 0), place(0, 180)], view);
  expect(above[0]).toBeCloseTo(1);
});
