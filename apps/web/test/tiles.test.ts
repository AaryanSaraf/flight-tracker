import { expect, test } from "vitest";
import { TILES, tileAt } from "../lib/tiles.ts";

const RADIANS = Math.PI / 180;

test("every place on Earth is in a tile that reaches it, also at the poles and the date line", () => {
  const used = new Set<number>();
  for (let latitude = -90; latitude <= 90; latitude += 1.5) {
    for (let longitude = -180; longitude <= 180; longitude += 1.5) {
      const number = tileAt(latitude, longitude);
      const tile = TILES[number];
      if (!tile) throw new Error(`No tile at ${latitude}, ${longitude}`);
      used.add(number);
      const [lat, lng] = [latitude * RADIANS, longitude * RADIANS];
      const distance = Math.hypot(
        Math.cos(lat) * Math.sin(lng) - tile.centre[0],
        Math.sin(lat) - tile.centre[1],
        Math.cos(lat) * Math.cos(lng) - tile.centre[2],
      );
      expect(distance).toBeLessThanOrEqual(tile.reach + 1e-9);
    }
  }
  expect(used.size, "and no tile is empty").toBe(TILES.length);
});

test("180° east and 180° west are the same place", () => {
  expect(tileAt(10, 180)).toBe(tileAt(10, -180));
  expect(tileAt(10, 190)).toBe(tileAt(10, -170));
});

test("no tile is much larger than another", () => {
  const reaches = TILES.map((tile) => tile.reach);
  expect(Math.max(...reaches) / Math.min(...reaches)).toBeLessThan(1.5);
});
