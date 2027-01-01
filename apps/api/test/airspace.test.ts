import { brotliDecompressSync } from "node:zlib";
import { aircraftAt, readCallsigns, readSnapshot } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { createAirspace, filesOf, usefulOf } from "../src/business/modules/airspace/index.ts";
import type { SavedVersion } from "../src/data/feed-store.ts";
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
const unpack = (file: Uint8Array) => Uint8Array.from(brotliDecompressSync(file)).buffer;

test("keeps callsigns in the same order as the aircraft, and that order steady", () => {
  const useful = usefulOf(
    at(
      100,
      { icao24: "c00000", callsign: "THIRD" },
      { icao24: "a00000", callsign: "FIRST" },
      { icao24: "b00000", callsign: "" },
    ),
    null,
  );
  const { world, callsigns } = filesOf(100, useful?.flying ?? []);
  const snapshot = readSnapshot(unpack(world));
  expect([0, 1, 2].map((i) => aircraftAt(snapshot, i).icao24)).toEqual(["a00000", "b00000", "c00000"]);
  const letters = Buffer.from(readCallsigns(unpack(callsigns), 3)).toString("latin1");
  expect(letters).toBe("FIRST           THIRD   ");
});

test("leaves out aircraft whose position is too old to be useful", () => {
  const useful = usefulOf(at(100, { positionAgeSeconds: 255 }, { positionAgeSeconds: 256 }), null);
  expect(useful?.all).toHaveLength(1);
});

test("aircraft on the ground are only good for the end of a path", () => {
  const useful = usefulOf(at(100, { icao24: "a00000", onGround: true }, {}), null);
  expect(useful?.flying.map((one) => one.icao24)).toEqual(["8960f8"]);
  expect(useful?.all).toHaveLength(2);
});

test("ignores a picture that isn't newer, so a version never changes", () => {
  const before = { observedAt: 100, flying: 1 };
  expect(usefulOf(at(100, {}, { icao24: "a00000" }), before)).toBeNull();
  expect(usefulOf(at(99, {}), before)).toBeNull();
});

test("refuses a picture from the future, which would block every one after it", () => {
  const now = Math.floor(Date.now() / 1_000);
  expect(() => usefulOf(at(now + 86_400, {}), null)).toThrow(/future/);
  expect(usefulOf(at(now + 60, {}), null), "a clock that is a little off is fine").not.toBeNull();
});

test("keeps the last picture when most aircraft suddenly go missing, but not for ever", () => {
  const [one, two] = [{ icao24: "000001" }, { icao24: "000002" }];
  const before = { observedAt: 1_000, flying: 3 };
  expect(() => usefulOf(at(1_096, one), before)).toThrow("Only 1 aircraft, after 3");
  expect(usefulOf(at(1_096, one, two), before), "two of three is possible").not.toBeNull();
  expect(() => usefulOf(at(1_096), before)).toThrow("Only 0 aircraft");
  const parked = { icao24: "000009", onGround: true };
  expect(() => usefulOf(at(1_096, one, parked), before), "the parked one doesn't count").toThrow();
  expect(usefulOf(at(1_600, one), before)).not.toBeNull();
});

test("finds one aircraft in the newest version, with what it sends", async () => {
  const files = { ...filesOf(100, [{ ...plane, icao24: "a00000", callsign: "" }, plane]), flights: null };
  const saved: SavedVersion = { observedAt: 100, flying: 2, ...files };
  let asked = 0;
  const airspace = createAirspace({
    source: "simulated",
    store: {
      newest: async () => ({ version: saved, poll: null }),
      version: async () => {
        asked++;
        return saved;
      },
    },
  });
  expect(await airspace.aircraft("8960f8")).toMatchObject({ callsign: "UAE72V", altitudeFeet: 38_000 });
  expect(await airspace.aircraft("a00000")).toMatchObject({ callsign: "" });
  expect(await airspace.aircraft("ffffff")).toBeNull();
  expect(asked, "a version never changes, so once is enough").toBe(1);
});

test("people who ask at the same moment share one question", async () => {
  let [asked, missing] = [0, 0];
  const airspace = createAirspace({
    source: "simulated",
    store: {
      async newest() {
        asked++;
        return { version: null, poll: null };
      },
      async version() {
        missing++;
        return null;
      },
    },
  });
  await Promise.all(Array.from({ length: 1_000 }, () => airspace.newest()));
  expect(asked).toBe(1);
  await airspace.newest();
  expect(asked, "and the next one gets a new answer").toBe(2);
  expect([await airspace.version(5), await airspace.version(5), missing], "it may come yet").toEqual([
    null,
    null,
    2,
  ]);
  expect([await airspace.version(Number.NaN), await airspace.version(-5), missing]).toEqual([null, null, 2]);
});
