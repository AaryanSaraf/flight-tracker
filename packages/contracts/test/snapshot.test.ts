import { expect, test } from "vitest";
import { aircraftAt, encodeSnapshot, readSnapshot, type SnapshotAircraft } from "../src/index.ts";

const plane: SnapshotAircraft = {
  icao24: "8960f8",
  latitude: 40.085,
  longitude: 23.875,
  altitudeFeet: 38_000,
  headingDegrees: 304.6,
  groundSpeedKnots: 451,
  climbFeetPerMinute: 128,
  positionAgeSeconds: 1,
  onGround: false,
};

function roundTrip(changes: Partial<SnapshotAircraft>): SnapshotAircraft {
  return aircraftAt(readSnapshot(encodeSnapshot(1_798_793_982, [{ ...plane, ...changes }]).buffer), 0);
}

/** The same numbers every time, so a failure can be repeated. */
function repeatableRandom(seed: number) {
  let state = seed;
  return (low: number, high: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return low + (state / 2 ** 32) * (high - low);
  };
}

test("random aircraft survive within the precision docs/TDD.md promises", () => {
  const random = repeatableRandom(7);
  const aircraft = Array.from(
    { length: 5_000 },
    (): SnapshotAircraft => ({
      icao24: Math.floor(random(0, 2 ** 24))
        .toString(16)
        .padStart(6, "0"),
      latitude: random(-90, 90),
      longitude: random(-180, 180),
      altitudeFeet: random(0, 1) < 0.1 ? null : random(-1_000, 60_000),
      headingDegrees: random(0, 360),
      groundSpeedKnots: random(0, 1_000),
      climbFeetPerMinute: random(-16_000, 16_000),
      positionAgeSeconds: random(0, 255),
      onGround: random(0, 1) < 0.1,
    }),
  );

  const snapshot = readSnapshot(encodeSnapshot(1_798_793_982, aircraft).buffer);
  expect(snapshot).toMatchObject({ observedAt: 1_798_793_982, count: 5_000 });

  const METRES_PER_DEGREE = 111_320;
  const worst = { metres: 0, feet: 0, degrees: 0, knots: 0, climb: 0, seconds: 0 };
  aircraft.forEach((sent, i) => {
    const got = aircraftAt(snapshot, i);
    expect([got.icao24, got.onGround, got.altitudeFeet === null]).toEqual([
      sent.icao24,
      sent.onGround,
      sent.altitudeFeet === null,
    ]);
    const around = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    const note = (key: keyof typeof worst, error: number) => {
      worst[key] = Math.max(worst[key], error);
    };
    note("metres", Math.abs(got.latitude - sent.latitude) * METRES_PER_DEGREE);
    note("metres", around(got.longitude, sent.longitude) * METRES_PER_DEGREE);
    note("feet", Math.abs((got.altitudeFeet ?? 0) - (sent.altitudeFeet ?? 0)));
    note("degrees", around(got.headingDegrees, sent.headingDegrees));
    note("knots", Math.abs(got.groundSpeedKnots - sent.groundSpeedKnots));
    note("climb", Math.abs(got.climbFeetPerMinute - sent.climbFeetPerMinute));
    note("seconds", Math.abs(got.positionAgeSeconds - sent.positionAgeSeconds));
  });
  expect(worst.metres).toBeLessThan(2);
  expect(worst.feet).toBeLessThanOrEqual(12.5);
  expect(worst.degrees).toBeLessThan(0.71);
  expect(worst.knots).toBeLessThanOrEqual(2);
  expect(worst.climb).toBeLessThanOrEqual(64);
  expect(worst.seconds).toBeLessThanOrEqual(0.5);
});

test("an aircraft takes 16 bytes", () => {
  expect(encodeSnapshot(1, Array(1_000).fill(plane)).length).toBe(12 + 16_000);
});

test("no aircraft at all is a valid picture", () => {
  expect(readSnapshot(encodeSnapshot(1, []).buffer).count).toBe(0);
});

test.each([
  ["the poles and the date line", { latitude: 90, longitude: 180 }, { latitude: 90, longitude: -180 }],
  ["the other pole", { latitude: -90, longitude: -180 }, { latitude: -90, longitude: -180 }],
  ["a heading just short of north", { headingDegrees: 359.9 }, { headingDegrees: 0 }],
  ["faster than the column can hold", { groundSpeedKnots: 1_050 }, { groundSpeedKnots: 1_020 }],
  ["a climb the column can't hold", { climbFeetPerMinute: 17_344 }, { climbFeetPerMinute: 16_256 }],
  ["a position hours old", { positionAgeSeconds: 14_574 }, { positionAgeSeconds: 255 }],
  ["below sea level", { altitudeFeet: -275 }, { altitudeFeet: -275 }],
])("%s", (_name, sent, expected) => {
  expect(roundTrip(sent)).toMatchObject(expected);
});

test("refuses bytes it would misread", () => {
  const good = encodeSnapshot(1, [plane]);
  const otherFormat = good.slice();
  otherFormat[0] = 2;
  expect(() => readSnapshot(otherFormat.buffer)).toThrow(/format 2/);
  expect(() => readSnapshot(good.slice(0, -1).buffer)).toThrow(/1 aircraft/);
  expect(() => readSnapshot(new ArrayBuffer(3))).toThrow(/cut short/);
  expect(() => aircraftAt(readSnapshot(good.buffer), 1)).toThrow(RangeError);
});
