import type { Snapshot } from "@flight-tracker/contracts";
import { read3 } from "@flight-tracker/contracts";
import { Matrix4, type PerspectiveCamera } from "three";
import { type Pose, predict } from "./motion.ts";

const matrix = new Matrix4();

/** What the visitor sees: where they look from, and the size of the globe's canvas in CSS pixels. */
export type View = { camera: PerspectiveCamera; width: number; height: number; radius: number };

/**
 * The address of the aircraft nearest to a place on the screen, if one is within `reach` CSS pixels. Checks
 * every aircraft, which takes about a millisecond, so for clicks and mouse movements and not for every frame.
 */
export function aircraftNear(
  snapshot: Snapshot,
  now: number,
  { camera, width, height, radius }: View,
  [x, y]: readonly [x: number, y: number],
  reach: number,
  counts: (index: number) => boolean = () => true,
): number | null {
  camera.updateMatrixWorld();
  const e = matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const distance = camera.position.length();
  const eye = camera.position;
  const pose: Pose = [0, 0, 0, 0, 0, 0];
  let nearest: number | null = null;
  let closest = reach;
  for (let i = 0; i < snapshot.count; i++) {
    const [px, py, pz] = predict(snapshot, i, now, pose);
    // Behind the horizon, where it isn't drawn either.
    if ((px * eye.x + py * eye.y + pz * eye.z) / distance < radius / distance) continue;
    const [sx, sy, sz] = [px * radius, py * radius, pz * radius];
    const w = (e[3] ?? 0) * sx + (e[7] ?? 0) * sy + (e[11] ?? 0) * sz + (e[15] ?? 0);
    const right = ((e[0] ?? 0) * sx + (e[4] ?? 0) * sy + (e[8] ?? 0) * sz + (e[12] ?? 0)) / w;
    const up = ((e[1] ?? 0) * sx + (e[5] ?? 0) * sy + (e[9] ?? 0) * sz + (e[13] ?? 0)) / w;
    const off = Math.hypot(((right + 1) / 2) * width - x, ((1 - up) / 2) * height - y);
    if (off >= closest || !counts(i)) continue;
    closest = off;
    nearest = read3(snapshot.columns.address, i);
  }
  return nearest;
}
