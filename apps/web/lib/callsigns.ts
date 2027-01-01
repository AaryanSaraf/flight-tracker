import { CALLSIGN_LENGTH, read3, type Snapshot } from "@flight-tracker/contracts";
import { type Pose, predict } from "./motion.ts";

const SPACE = 32;

/** One callsign after another, in the order of the snapshot they belong to. */
export type Callsigns = Uint8Array<ArrayBuffer>;

/** Nobody has a name yet. */
export const noCallsigns = (count: number): Callsigns => new Uint8Array(CALLSIGN_LENGTH * count).fill(SPACE);

/** For each aircraft of a newer snapshot, where it was in an older one. -1 if it wasn't there. */
export function placesBefore(from: Snapshot, to: Snapshot): Int32Array {
  const placeOf = new Map<number, number>();
  for (let i = 0; i < from.count; i++) placeOf.set(read3(from.columns.address, i), i);
  return Int32Array.from({ length: to.count }, (_, i) => placeOf.get(read3(to.columns.address, i)) ?? -1);
}

/** What we know about each aircraft, in the order of a newer snapshot. `size` is how many values each has. */
export function carryOver<Values extends Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer>>(
  before: Values,
  places: Int32Array,
  size: number,
  carried: Values,
): Values {
  places.forEach((place, i) => {
    if (place >= 0) carried.set(before.subarray(place * size, (place + 1) * size), i * size);
  });
  return carried;
}

/** In CSS pixels, with some space around it. */
export const LABEL = { width: 76, height: 22 };

/** Of aircraft, between two looks at the clock. */
const STEP = 128;
/** Above every scale there is, for a label with nobody near it. */
const PLENTY = 1;
const ON_GROUND = 1;

/**
 * How far you can zoom out before each label touches a more important one, as an angle per pixel seen from
 * the Earth's centre. The GPU shows a label while the view is closer than that, so no label overlaps another,
 * none flickers while the globe turns, and no work is left for each frame.
 *
 * Aircraft in the air come before those on the ground, and then the order of their addresses decides, which
 * is the same in every update. Labels first appear at the scale `furthest`. One that would still touch
 * another at the scale `closest` is never shown, so it gets 0 and stands in nobody's way. Neither do those
 * that don't count.
 *
 * It pauses after every few aircraft, because all of them in one go would block the page for 50 ms.
 */
export function* labelRoom(
  snapshot: Snapshot,
  callsigns: Callsigns,
  now: number,
  {
    furthest,
    closest,
    counts = () => true,
  }: { furthest: number; closest: number; counts?: (index: number) => boolean },
): Generator<undefined, Float32Array<ArrayBuffer>> {
  const room = new Float32Array(snapshot.count);
  // Cubes as wide as a label at that scale: whoever it can touch is in its own cube or one beside it.
  const cube = LABEL.width * furthest;
  const cubes = new Map<number, number[]>();
  const perSide = Math.ceil(2 / cube) + 2;
  const cubeAt = (x: number, y: number, z: number) =>
    (Math.floor((x + 1) / cube) * perSide + Math.floor((y + 1) / cube)) * perSide +
    Math.floor((z + 1) / cube);
  const pose: Pose = [0, 0, 0, 0, 0, 0];

  for (const onGround of [0, ON_GROUND]) {
    for (let i = 0; i < snapshot.count; i++) {
      if (i % STEP === 0) yield;
      if (((snapshot.columns.flags[i] ?? 0) & ON_GROUND) !== onGround) continue;
      if (callsigns[i * CALLSIGN_LENGTH] === SPACE || !counts(i)) continue;
      const [x, y, z] = predict(snapshot, i, now, pose);
      // North is up on the screen, and east is to the right.
      const level = Math.hypot(x, z) || 1;
      let space = PLENTY;
      for (let dx = -cube; dx <= cube; dx += cube) {
        for (let dy = -cube; dy <= cube; dy += cube) {
          for (let dz = -cube; dz <= cube; dz += cube) {
            const others = cubes.get(cubeAt(x + dx, y + dy, z + dz));
            if (!others) continue;
            for (let at = 0; at < others.length; at += 3) {
              const [ox = 0, oy = 0, oz = 0] = [others[at], others[at + 1], others[at + 2]];
              const east = Math.abs((ox * z - oz * x) / level);
              const north = Math.abs(oy * level - ((ox * x + oz * z) * y) / level);
              space = Math.min(space, Math.max(east / LABEL.width, north / LABEL.height));
            }
          }
        }
      }
      if (space < closest) continue;
      room[i] = space;
      const key = cubeAt(x, y, z);
      const others = cubes.get(key);
      if (others) others.push(x, y, z);
      else cubes.set(key, [x, y, z]);
    }
  }
  return room;
}
