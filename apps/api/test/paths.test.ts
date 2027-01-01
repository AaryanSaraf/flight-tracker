import { encodeSnapshot, readSnapshot, type SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { createPaths } from "../src/business/modules/airspace/paths.ts";

const plane: SnapshotAircraft = {
  icao24: "8960f8",
  latitude: 0,
  longitude: 0,
  altitudeFeet: 38_000,
  headingDegrees: 90,
  groundSpeedKnots: 450,
  climbFeetPerMinute: 0,
  positionAgeSeconds: 0,
  onGround: false,
};
const at = (seconds: number, ...changes: Partial<SnapshotAircraft>[]) =>
  readSnapshot(
    encodeSnapshot(
      1_000 + seconds,
      changes.map((change) => ({ ...plane, ...change })),
    ).buffer,
  );

test("keeps every turn, but few points of a straight line", () => {
  const paths = createPaths();
  for (let i = 0; i <= 8; i++) paths.add(at(100 * i, { longitude: i }));
  paths.add(at(900, { longitude: 9, headingDegrees: 120 }));
  expect(paths.find("8960f8")?.map(([, longitude]) => longitude)).toEqual([0, 3, 6, 9]);
});

test("starts again after landing, and after a long time out of sight", () => {
  const paths = createPaths();
  paths.add(at(0, { longitude: 1 }));
  paths.add(at(400, { longitude: 2 }));
  paths.add(at(800, { longitude: 3, onGround: true }));
  paths.add(at(1_200, { longitude: 4 }));
  expect(paths.find("8960f8")?.map(([, longitude]) => longitude)).toEqual([3, 4]);
  paths.add(at(3_000, { longitude: 9 }));
  expect(paths.find("8960f8")).toEqual([[0, 9]]);
});

test("forgets aircraft that are gone", () => {
  const paths = createPaths();
  paths.add(at(0, {}, { icao24: "aaaaaa" }));
  paths.add(at(600, {}));
  expect(paths.find("aaaaaa"), "may come back").not.toBeNull();
  paths.add(at(1_000, {}));
  expect(paths.find("aaaaaa")).toBeNull();
});
