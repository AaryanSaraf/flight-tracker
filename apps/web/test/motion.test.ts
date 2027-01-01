import { expect, test } from "vitest";
import { type Corrections, correctionsFor, type Pose, predict } from "../lib/motion.ts";
import { snapshotOf } from "./aircraft.ts";

const NOW = 1_800_000_000;
const DEGREES = 180 / Math.PI;

const poseOf = (...[snapshot, index, now]: [ReturnType<typeof snapshotOf>, number, number]) =>
  predict(snapshot, index, now, [0, 0, 0, 0, 0, 0]);

function place([x, y, z]: Pose) {
  return { latitude: Math.asin(y) * DEGREES, longitude: Math.atan2(x, z) * DEGREES };
}

test("an airliner covers 24 km in the 96 seconds between updates", () => {
  const { latitude, longitude } = place(poseOf(snapshotOf(NOW, {}), 0, NOW + 96));
  expect(latitude).toBeCloseTo(0, 4);
  expect((longitude / 360) * 40_030).toBeCloseTo(23.7, 1);
});

test("the age of a position counts as flying time", () => {
  const fresh = poseOf(snapshotOf(NOW, {}), 0, NOW + 60);
  const aged = poseOf(snapshotOf(NOW + 20, { positionAgeSeconds: 20 }), 0, NOW + 60);
  fresh.forEach((value, i) => {
    expect(aged[i]).toBeCloseTo(value, 6);
  });
});

test.each([
  ["the date line", { longitude: 179.95 }, { longitude: -179.84 }],
  ["the north pole", { latitude: 89.95, headingDegrees: 0 }, { latitude: 89.84, longitude: 180 }],
])("flies straight across %s", (_, from, to) => {
  const arrived = place(poseOf(snapshotOf(NOW, from), 0, NOW + 96));
  // 180° and -180° are the same meridian.
  arrived.longitude = Math.abs(arrived.longitude) > 179.99 ? 180 : arrived.longitude;
  for (const [axis, degrees] of Object.entries(to)) {
    expect(arrived[axis as keyof typeof arrived]).toBeCloseTo(degrees, 1);
  }
});

test("without news for 10 minutes, an aircraft stops instead of flying on for ever", () => {
  const snapshot = snapshotOf(NOW, {});
  expect(poseOf(snapshot, 0, NOW + 3_600)).toEqual(poseOf(snapshot, 0, NOW + 600));
  // A visitor's clock can be behind. That must not send aircraft backwards.
  expect(poseOf(snapshot, 0, NOW - 60)).toEqual(poseOf(snapshot, 0, NOW));
});

/** What the GPU does with a correction. */
function drawn(pose: Pose, corrections: Corrections, index: number, glide: number) {
  const [x = 0, y = 0, z = 0, turn = 0] = corrections.slice(4 * index, 4 * index + 4);
  const at = [pose[0] + x * glide, pose[1] + y * glide, pose[2] + z * glide] as const;
  const length = Math.hypot(...at);
  return { at: at.map((value) => value / length), turn: turn * glide };
}

test("nothing jumps when an update arrives, even while the last one is still being worked off", () => {
  const first = snapshotOf(NOW, { longitude: 0 });
  const second = snapshotOf(NOW + 96, { longitude: 0.5, latitude: 0.1, headingDegrees: 135 });
  const third = snapshotOf(NOW + 97, { longitude: 0.3, headingDegrees: 90 });

  const nothing = correctionsFor(undefined, first, NOW);
  expect([...nothing]).toEqual([0, 0, 0, 0]);

  const shown = { snapshot: first, corrections: nothing, glide: 0 };
  const corrections = correctionsFor(shown, second, NOW + 98);
  const before = poseOf(first, 0, NOW + 98);
  const after = drawn(poseOf(second, 0, NOW + 98), corrections, 0, 1);
  after.at.forEach((value, axis) => {
    expect(value).toBeCloseTo(before[axis] ?? 0, 6);
  });
  // It was heading 90° and is now heading 135°, so it starts 45° to the left.
  expect(after.turn * DEGREES).toBeCloseTo(-45, 0);

  const halfway = drawn(poseOf(second, 0, NOW + 99), corrections, 0, 0.4);
  const next = correctionsFor({ snapshot: second, corrections, glide: 0.4 }, third, NOW + 99);
  const still = drawn(poseOf(third, 0, NOW + 99), next, 0, 1);
  still.at.forEach((value, axis) => {
    expect(value).toBeCloseTo(halfway.at[axis] ?? 0, 6);
  });
  expect(still.turn * DEGREES).toBeCloseTo(45 * 0.6, 0);
});

test("aircraft are matched by address, and newcomers and impossible jumps are not glided", () => {
  const before = snapshotOf(NOW, { icao24: "00000a" }, { icao24: "00000b", longitude: 10 });
  const after = snapshotOf(
    NOW,
    { icao24: "00000c", longitude: 10 },
    { icao24: "00000b", longitude: 10.1 },
    { icao24: "00000a", longitude: 40 },
  );
  const corrections = correctionsFor(
    { snapshot: before, corrections: new Float32Array(8), glide: 0 },
    after,
    NOW,
  );
  const moves = [0, 1, 2].map((i) => corrections.slice(4 * i, 4 * i + 3).some((value) => value !== 0));
  expect(moves).toEqual([false, true, false]);
});
