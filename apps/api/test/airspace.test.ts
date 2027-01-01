import { aircraftAt, readSnapshot } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { createAirspace } from "../src/business/modules/airspace/index.ts";
import type { Positions, ReportedAircraft } from "../src/data/position-provider.ts";

const plane: ReportedAircraft = {
  icao24: "8960f8",
  callsign: "UAE72V",
  latitude: 40,
  longitude: 23,
  altitudeFeet: 38_000,
  headingDegrees: 304,
  groundSpeedKnots: 450,
  climbFeetPerMinute: 0,
  positionAgeSeconds: 1,
  onGround: false,
};
const at = (observedAt: number, ...changes: Partial<ReportedAircraft>[]): Positions => ({
  observedAt,
  aircraft: changes.map((change) => ({ ...plane, ...change })),
  creditsLeft: null,
});

test("keeps callsigns in the same order as the aircraft", () => {
  const version = createAirspace().publish(
    at(
      100,
      { icao24: "c00000", callsign: "THIRD" },
      { icao24: "a00000", callsign: "FIRST" },
      { icao24: "b00000", callsign: "" },
    ),
  );
  const snapshot = readSnapshot(Uint8Array.from(version?.worldFile.plain ?? []).buffer);
  const order = [0, 1, 2].map((i) => [aircraftAt(snapshot, i).icao24, version?.callsigns[i]]);
  expect(order).toEqual([
    ["a00000", "FIRST"],
    ["b00000", ""],
    ["c00000", "THIRD"],
  ]);
  expect(version?.callsignFile.plain.toString("latin1")).toBe("FIRST           THIRD   ");
});

test("leaves out aircraft whose position is too old to be useful", () => {
  const version = createAirspace().publish(at(100, { positionAgeSeconds: 255 }, { positionAgeSeconds: 256 }));
  expect(version?.callsigns).toHaveLength(1);
});

test("ignores a picture that isn't newer, so a version never changes", () => {
  const airspace = createAirspace();
  const first = airspace.publish(at(100, {}));
  expect(airspace.publish(at(100, {}, { icao24: "a00000" }))).toBeNull();
  expect(airspace.publish(at(99, {}))).toBeNull();
  expect(airspace.current()).toBe(first);
});

test("refuses a picture from the future, which would block every one after it", () => {
  const airspace = createAirspace();
  const now = Math.floor(Date.now() / 1_000);
  expect(() => airspace.publish(at(now + 86_400, {}))).toThrow(/future/);
  expect(airspace.publish(at(now + 60, {})), "a clock that is a little off is fine").not.toBeNull();
});

test("keeps the last few versions, not all of them", () => {
  const airspace = createAirspace();
  for (let time = 1; time <= 8; time++) airspace.publish(at(time, {}));
  expect([8, 4, 3].map((version) => airspace.find(version) !== null)).toEqual([true, true, false]);
});

test("restores a saved version exactly, and refuses one that is damaged", () => {
  const version = createAirspace().publish(at(100, {}, { icao24: "a00000" }));
  if (!version) throw new Error("expected a version");
  const saved = { world: version.worldFile.plain, callsigns: version.callsigns };
  const restarted = createAirspace();
  restarted.restore(saved);
  expect(restarted.current()).toEqual(version);

  expect(() => createAirspace().restore({ ...saved, callsigns: ["ONE"] })).toThrow(/2 aircraft/);
  expect(() => createAirspace().restore({ ...saved, world: saved.world.subarray(1) })).toThrow();
});
