import { PerspectiveCamera, Raycaster, Sphere, Vector2, Vector3 } from "three";
import { expect, test } from "vitest";
import { tileAt } from "../lib/tiles.ts";
import { createForecast, kilometresPerPixel, tilesInView } from "../lib/view.ts";

const RADIUS = 100;
const DEGREES = 180 / Math.PI;

const above = (latitude: number, longitude: number, height: number) =>
  new Vector3().setFromSphericalCoords(RADIUS + height, (90 - latitude) / DEGREES, longitude / DEGREES);

function cameraAbove(latitude: number, longitude: number, height: number) {
  const camera = new PerspectiveCamera(50, 1440 / 830, 1, 1_000);
  camera.position.copy(above(latitude, longitude, height));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

test.each([
  ["Europe, close", 50, 10, 20],
  ["Europe, further away", 50, 10, 70],
  ["the date line", 10, 179, 30],
  ["the north pole", 89, 0, 30],
  ["the whole Earth", 30, 0, 165],
])("%s: every place on the screen is in one of the tiles", (_, latitude, longitude, height) => {
  const camera = cameraAbove(latitude, longitude, height);
  const tiles = tilesInView(camera, RADIUS);
  const ray = new Raycaster();
  const earth = new Sphere(new Vector3(), RADIUS);
  const hit = new Vector3();
  for (let x = -1; x <= 1; x += 0.05) {
    for (let y = -1; y <= 1; y += 0.05) {
      ray.setFromCamera(new Vector2(x, y), camera);
      if (!ray.ray.intersectSphere(earth, hit)) continue;
      const at = hit.divideScalar(RADIUS);
      expect(tiles).toContain(tileAt(Math.asin(at.y) * DEGREES, Math.atan2(at.x, at.z) * DEGREES));
    }
  }
});

test("close up, most of the Earth's tiles are left out", () => {
  expect(tilesInView(cameraAbove(50, 10, 20), RADIUS).size).toBeLessThan(20);
});

test("the tiles nearest the middle of the view come first", () => {
  const [first] = tilesInView(cameraAbove(50, 10, 70), RADIUS);
  expect(first).toBe(tileAt(50, 10));
});

test("says how much of the Earth one pixel covers", () => {
  // 830 pixels show 2 × 30 × tan 25° of the globe's 100 units of radius, which are 6,371 km.
  expect(kilometresPerPixel(cameraAbove(0, 0, 30), 830, RADIUS)).toBeCloseTo(2.15, 2);
});

const LIMITS = { closest: 120, furthest: 400 };
const longitudeOf = ({ x, z }: Vector3) => Math.atan2(x, z) * DEGREES;

test("foresees where a turn and a zoom will have brought the camera", () => {
  const forecast = createForecast(LIMITS, 500);
  // 20° a second eastwards, coming 2% closer every 100 ms.
  const at = (ms: number) => above(0, ms / 50, 0).setLength(200 * 0.98 ** (ms / 100));
  let ahead = new Vector3();
  for (let ms = 0; ms <= 200; ms += 10) ahead = forecast(at(ms), ms);
  expect(longitudeOf(ahead)).toBeCloseTo((200 + 500) / 50, 1);
  expect(ahead.length()).toBeCloseTo(at(700).length(), 0);
});

test("expects nothing of a camera that stands still", () => {
  const forecast = createForecast(LIMITS, 500);
  const here = above(0, 0, 50);
  forecast(here, 0);
  expect(forecast(here, 60).distanceTo(here)).toBeCloseTo(0);
});

test("measures the speed on slow machines too, and sees almost none in one step after a pause", () => {
  const slow = createForecast(LIMITS, 1_000);
  slow(above(0, 0, 50), 0);
  expect(longitudeOf(slow(above(0, 4, 50), 400))).toBeCloseTo(4 + 10);
  const paused = createForecast(LIMITS, 1_000);
  paused(above(0, 0, 50), 0);
  expect(longitudeOf(paused(above(0, 3, 50), 5_000))).toBeCloseTo(3 + 0.6);
});

test("never foresees a place the camera can't go", () => {
  const forecast = createForecast(LIMITS, 500);
  forecast(above(0, 0, 50), 0);
  const ahead = forecast(above(0, 40, 30), 50);
  expect(ahead.length()).toBeCloseTo(LIMITS.closest);
  expect(longitudeOf(ahead), "nor the other side of the Earth after a flick").toBeCloseTo(40 + 60, 0);
});
