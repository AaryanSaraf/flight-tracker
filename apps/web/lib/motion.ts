import {
  KNOTS_PER_STEP,
  LATITUDE_STEPS,
  LONGITUDE_STEPS,
  read3,
  type Snapshot,
} from "@flight-tracker/contracts";

/**
 * Where aircraft are between updates: straight on, at their last known speed and heading.
 *
 * The GPU does this for every aircraft in every frame, in components/globe/aircraft-pose.ts. This copy
 * runs once per update, to work out how far each prediction was off. Change both together.
 *
 * Positions are points on a sphere of radius 1: y through the north pole, z through 0° north 0° east.
 */
const METRES_PER_SECOND_PER_KNOT = 0.514444;
const EARTH_METRES = 6_371_000;
/** Angle covered per second, seen from the Earth's centre, for each step of ground speed. */
export const RADIANS_PER_SPEED_STEP = (KNOTS_PER_STEP * METRES_PER_SECOND_PER_KNOT) / EARTH_METRES;

/** After this long without news, a guess is worth little, so the aircraft stops where it is. */
export const MAX_PREDICTED_SECONDS = 600;

/** A prediction further off than this (about 130 km) was wrong, so the aircraft jumps instead of racing there. */
const MAX_GLIDE = 0.02;

/** Position, then direction of travel, as x, y, z each. */
export type Pose = [number, number, number, number, number, number];

/** Writes into `out`, because this runs for every aircraft. `now` is in Unix seconds. */
export function predict({ observedAt, columns }: Snapshot, index: number, now: number, out: Pose): Pose {
  const latitude = (read3(columns.latitude, index) / LATITUDE_STEPS - 0.5) * Math.PI;
  const longitude = (read3(columns.longitude, index) / LONGITUDE_STEPS - 0.5) * 2 * Math.PI;
  const heading = ((columns.heading[index] ?? 0) / 128) * Math.PI;
  const age = now - observedAt + (columns.positionAge[index] ?? 0);
  const travelled =
    (columns.groundSpeed[index] ?? 0) *
    RADIANS_PER_SPEED_STEP *
    Math.min(MAX_PREDICTED_SECONDS, Math.max(0, age));

  const [sinLat, cosLat] = [Math.sin(latitude), Math.cos(latitude)];
  const [sinLng, cosLng] = [Math.sin(longitude), Math.cos(longitude)];
  const [toNorth, toEast] = [Math.cos(heading), Math.sin(heading)];
  const [stay, move] = [Math.cos(travelled), Math.sin(travelled)];

  const up = [cosLat * sinLng, sinLat, cosLat * cosLng] as const;
  const forward = [
    -sinLat * sinLng * toNorth + cosLng * toEast,
    cosLat * toNorth,
    -sinLat * cosLng * toNorth - sinLng * toEast,
  ] as const;
  for (const axis of [0, 1, 2] as const) {
    out[axis] = up[axis] * stay + forward[axis] * move;
    out[(axis + 3) as 3 | 4 | 5] = forward[axis] * stay - up[axis] * move;
  }
  return out;
}

/**
 * For each aircraft, what to add to its new prediction to get where it is drawn right now: x, y, z and an
 * angle to turn it by. The GPU shrinks this to nothing over about a second, so nobody sees a jump.
 */
export type Corrections = Float32Array<ArrayBuffer>;

/** What is on the screen. `glide` is the share of the corrections still applied, from 1 down to 0. */
export type Shown = { snapshot: Snapshot; corrections: Corrections; glide: number };

/** Moves `pose` to where it is drawn while a correction is still being worked off. */
export function correct(pose: Pose, corrections: Corrections, index: number, glide: number) {
  const at = 4 * index;
  const x = pose[0] + (corrections[at] ?? 0) * glide;
  const y = pose[1] + (corrections[at + 1] ?? 0) * glide;
  const z = pose[2] + (corrections[at + 2] ?? 0) * glide;
  const length = Math.hypot(x, y, z);
  const turn = (corrections[at + 3] ?? 0) * glide;
  const [stay, move] = [Math.cos(turn), Math.sin(turn)];
  const [, , , a, b, c] = pose;
  pose[0] = x / length;
  pose[1] = y / length;
  pose[2] = z / length;
  pose[3] = a * stay + (b * pose[2] - c * pose[1]) * move;
  pose[4] = b * stay + (c * pose[0] - a * pose[2]) * move;
  pose[5] = c * stay + (a * pose[1] - b * pose[0]) * move;
}

/** Aircraft that weren't there before, or were somewhere else entirely, get no correction. */
export function correctionsFor(shown: Shown | undefined, next: Snapshot, now: number): Corrections {
  const corrections = new Float32Array(4 * next.count);
  if (!shown) return corrections;

  const indexOf = new Map<number, number>();
  for (let i = 0; i < shown.snapshot.count; i++) indexOf.set(read3(shown.snapshot.columns.address, i), i);

  const from: Pose = [0, 0, 0, 0, 0, 0];
  const to: Pose = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < next.count; i++) {
    const before = indexOf.get(read3(next.columns.address, i));
    if (before === undefined) continue;
    correct(predict(shown.snapshot, before, now, from), shown.corrections, before, shown.glide);
    predict(next, i, now, to);
    const [x, y, z] = [from[0] - to[0], from[1] - to[1], from[2] - to[2]];
    if (Math.hypot(x, y, z) > MAX_GLIDE) continue;
    // To the right of the new direction: direction × up.
    const right = [
      to[4] * to[2] - to[5] * to[1],
      to[5] * to[0] - to[3] * to[2],
      to[3] * to[1] - to[4] * to[0],
    ];
    const ahead = from[3] * to[3] + from[4] * to[4] + from[5] * to[5];
    const aside = from[3] * (right[0] ?? 0) + from[4] * (right[1] ?? 0) + from[5] * (right[2] ?? 0);
    corrections.set([x, y, z, Math.atan2(aside, ahead)], 4 * i);
  }
  return corrections;
}
