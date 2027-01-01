import { expect, test } from "vitest";
import { pointAt } from "../lib/great-circle.ts";
import { nearestTo } from "../lib/nearby.ts";
import { snapshotOf } from "./aircraft.ts";

test("the nearest in the air come first, also across the date line", () => {
  const snapshot = snapshotOf(
    1_000,
    { icao24: "000001", longitude: 170 },
    { icao24: "000002", longitude: -178 },
    { icao24: "000003", longitude: 179, onGround: true },
    { icao24: "000004", longitude: 0 },
  );
  const here = pointAt({ latitude: 0, longitude: 179 });
  expect(nearestTo(snapshot, here, 10)).toEqual([2, 1, 4]);
  expect(nearestTo(snapshot, here, 1)).toEqual([2]);
});
