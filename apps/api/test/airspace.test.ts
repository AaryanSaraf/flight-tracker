import { aircraftAt, encodeSnapshot, readSnapshot } from "@flight-tracker/contracts";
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

test("leaves out aircraft on the ground, where a path ends and the next one begins", () => {
  const airspace = createAirspace();
  const parked = { icao24: "a00000", callsign: "PARKED", onGround: true };
  const version = airspace.publish(at(100, parked, { callsign: "FLYING" }));
  expect([version?.callsigns, version?.world.count]).toEqual([["FLYING"], 1]);
  expect(airspace.aircraft("a00000")).toBeNull();
  expect(airspace.aircraft("8960f8")).toMatchObject({ callsign: "FLYING", altitudeFeet: 38_000 });

  airspace.publish(at(160, { ...parked, onGround: false, latitude: 41 }));
  expect(airspace.path("a00000"), "starts at the airport").toEqual([[40, 23]]);
  airspace.publish(at(500, { ...parked, onGround: false, latitude: 42 }));
  expect(airspace.path("a00000")).toEqual([
    [40, 23],
    [42, 23],
  ]);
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

test("keeps the last picture when most aircraft suddenly go missing, but not for ever", () => {
  const airspace = createAirspace();
  const [one, two, three] = [{ icao24: "000001" }, { icao24: "000002" }, { icao24: "000003" }];
  airspace.publish(at(1_000, one, two, three));
  expect(() => airspace.publish(at(1_096, one))).toThrow("Only 1 aircraft, after 3");
  expect(airspace.current()?.version).toBe(1_000);
  expect(airspace.publish(at(1_192, one, two))?.version, "two of three is possible").toBe(1_192);
  expect(() => airspace.publish(at(1_288))).toThrow("Only 0 aircraft");
  expect(airspace.publish(at(1_792, { icao24: "000009", onGround: true }, one))?.version).toBe(1_792);
});

test("shows only those it is told to, and still judges a picture by all that are in the air", () => {
  const airspace = createAirspace();
  const all = ["000001", "000002", "000003", "000004"].map((icao24) => ({ icao24 }));
  airspace.publish(at(1_000, ...all));
  // One of four would be a source in trouble, if the other three hadn't arrived too.
  const version = airspace.publish(at(1_096, ...all), new Set(["000003"]));
  expect(version?.world.count).toBe(1);
  expect(airspace.aircraft("000003")).not.toBeNull();
  expect(airspace.aircraft("000001")).toBeNull();
  expect(() => airspace.publish(at(1_192, { icao24: "000003" }), new Set(["000003"]))).toThrow(
    "Only 1 aircraft, after 4",
  );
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

  // Saved by a version of this API that still showed them.
  const older = createAirspace();
  const landed = { ...plane, icao24: "a00000", onGround: true };
  older.restore({ world: encodeSnapshot(100, [landed, plane]), callsigns: ["LANDED", "FLYING"] });
  expect(older.current()?.callsigns).toEqual(["FLYING"]);

  expect(() => createAirspace().restore({ ...saved, callsigns: ["ONE"] })).toThrow(/2 aircraft/);
  expect(() => createAirspace().restore({ ...saved, world: saved.world.subarray(1) })).toThrow();
});
