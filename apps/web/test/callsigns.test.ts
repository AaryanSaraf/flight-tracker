import { CALLSIGN_LENGTH, encodeCallsigns, type SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { carryOver, LABEL, labelRoom, noCallsigns, placesBefore } from "../lib/callsigns.ts";
import { snapshotOf } from "./aircraft.ts";

const NOW = 1_800_000_000;
const DEGREE = Math.PI / 180;
/** 1° is 20 pixels here. */
const SCALES = { furthest: DEGREE / 20, closest: DEGREE / 100 };

/** All of it at once, which the page never does. */
function finish<Value>(work: Generator<undefined, Value>): Value {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

test("an aircraft keeps its name when an update changes the order", () => {
  const before = snapshotOf(NOW, { icao24: "a00001" }, { icao24: "a00003" });
  const after = snapshotOf(NOW + 96, { icao24: "a00001" }, { icao24: "a00002" }, { icao24: "a00003" });
  const places = placesBefore(before, after);
  expect([...places]).toEqual([0, -1, 1]);
  const names = encodeCallsigns(["FIRST", "THIRD"]);
  expect(carryOver(names, places, CALLSIGN_LENGTH, noCallsigns(3))).toEqual(
    encodeCallsigns(["FIRST", "", "THIRD"]),
  );
});

test.each<[string, Partial<SnapshotAircraft>, number, Partial<SnapshotAircraft>?]>([
  ["side by side", { longitude: 2 }, (2 * DEGREE) / LABEL.width],
  ["one above the other", { latitude: 1 }, DEGREE / LABEL.height],
  ["across the date line", { longitude: -179 }, (2 * DEGREE) / LABEL.width, { longitude: 179 }],
  [
    "far north, where degrees of longitude are short",
    { latitude: 60, longitude: 4 },
    (2 * DEGREE) / LABEL.width,
    { latitude: 60 },
  ],
  ["too far apart to ever touch", { longitude: 20 }, 1],
])("two labels %s: the second has room until they touch", (_, second, expected, first) => {
  const still = { groundSpeedKnots: 0 };
  const snapshot = snapshotOf(NOW, { ...still, ...first }, { ...still, ...second });
  const [important, other] = finish(labelRoom(snapshot, encodeCallsigns(["ONE", "TWO"]), NOW, SCALES));
  expect(important).toBe(1);
  expect((other ?? 0) / expected).toBeCloseTo(1, 2);
});

test("aircraft in the air come first, and those without a name take no room", () => {
  const still = { groundSpeedKnots: 0 };
  const snapshot = snapshotOf(NOW, { ...still, onGround: true }, still, still);
  const room = finish(labelRoom(snapshot, encodeCallsigns(["PARKED", "", "FLYING"]), NOW, SCALES));
  expect([...room]).toEqual([0, 0, 1]);
});

test("those that are faded take no room from the others", () => {
  const still = { groundSpeedKnots: 0 };
  const snapshot = snapshotOf(NOW, still, still);
  const counts = (index: number) => index === 1;
  const room = finish(labelRoom(snapshot, encodeCallsigns(["FADED", "BRIGHT"]), NOW, { ...SCALES, counts }));
  expect([...room]).toEqual([0, 1]);
});

test("where traffic is thick, no two of the labels shown touch", () => {
  const traffic = Array.from({ length: 1_500 }, (_, i) => ({
    latitude: 45 + ((i * 0.618) % 1) * 10,
    longitude: 5 + ((i * 0.414) % 1) * 15,
    groundSpeedKnots: 0,
  }));
  const names = encodeCallsigns(traffic.map((_, i) => `N${i}`));
  const room = finish(labelRoom(snapshotOf(NOW, ...traffic), names, NOW, SCALES));
  for (const [scale, atLeast] of [
    [SCALES.furthest, 5],
    [SCALES.furthest / 2, 20],
    [SCALES.closest, 100],
  ] as const) {
    const shown = traffic.filter((_, i) => (room[i] ?? 0) > scale);
    expect(shown.length).toBeGreaterThan(atLeast);
    for (const one of shown) {
      const touching = shown.filter((other) => {
        const east = Math.abs(one.longitude - other.longitude) * DEGREE * Math.cos(one.latitude * DEGREE);
        const north = Math.abs(one.latitude - other.latitude) * DEGREE;
        // A little less than the full size, because the Earth is round and this test's sums are flat.
        return east < 0.9 * LABEL.width * scale && north < 0.9 * LABEL.height * scale;
      });
      expect(touching).toEqual([one]);
    }
  }
});
