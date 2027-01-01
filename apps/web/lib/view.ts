import { Frustum, Matrix4, type PerspectiveCamera, Quaternion, Sphere, Vector3 } from "three";
import { TILES, type Tile } from "./tiles.ts";

const EARTH_KM = 6_371;

/** How much of the Earth one CSS pixel covers at the middle of the globe. `radius` is the globe's, in the scene. */
export function kilometresPerPixel(camera: PerspectiveCamera, viewHeight: number, radius: number): number {
  const height = camera.position.length() - radius;
  const sceneUnits = 2 * height * Math.tan((camera.fov * Math.PI) / 360);
  return ((sceneUnits / viewHeight) * EARTH_KM) / radius;
}

const frustum = new Frustum();
const matrix = new Matrix4();
const sphere = new Sphere();
const towards = new Vector3();

const ALL_TILES: readonly number[] = [...TILES.keys()];

/**
 * Which of these tiles a camera can see: inside its view, and not behind the horizon. May include a few just
 * outside, never leaves one out. Those nearest the middle of the view come first. The camera looks at the
 * middle of the Earth.
 */
export function tilesInView(
  camera: PerspectiveCamera,
  radius: number,
  tiles: Iterable<number> = ALL_TILES,
): Set<number> {
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
  const distance = camera.position.length();
  towards.copy(camera.position).divideScalar(distance);
  const horizon = Math.acos(Math.min(1, radius / distance));

  const seen: { tile: number; angle: number }[] = [];
  for (const tile of tiles) {
    const { centre, reach } = TILES[tile] as Tile;
    sphere.center.set(...centre);
    // `reach` is a straight line through the Earth, and the horizon is an angle.
    const angle = sphere.center.angleTo(towards);
    if (angle > horizon + 2 * Math.asin(reach / 2)) continue;
    sphere.center.multiplyScalar(radius);
    sphere.radius = reach * radius;
    if (frustum.intersectsSphere(sphere)) seen.push({ tile, angle });
  }
  return new Set(seen.sort((a, b) => a.angle - b.angle).map(({ tile }) => tile));
}

/** Long enough to measure a speed by, short enough to notice a change of direction. */
const SAMPLE_MS = 50;
/** Without frames for this long, the camera stood still, whatever the next one shows. */
const PAUSE_MS = 300;
/** How far to look ahead. docs/PERF.md compares a few. */
export const LOOK_AHEAD_MS = 1_000;
/** A quick flick would otherwise predict the far side of the Earth. */
const MAX_TURN = Math.PI / 3;

export type Forecast = (position: Vector3, now: number) => Vector3;

/**
 * Guesses where the camera will be in a moment, if it keeps turning and zooming as it does now. `now` is in
 * milliseconds. Returns the same vector every time.
 */
export function createForecast(
  limits: { closest: number; furthest: number },
  lookAheadMs = LOOK_AHEAD_MS,
): Forecast {
  const last = new Vector3();
  let lastAt = Number.NEGATIVE_INFINITY;
  const turn = new Quaternion();
  let zoom = 1;
  const [from, to, axis, ahead] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

  return (position, now) => {
    const elapsed = now - lastAt;
    if (elapsed >= SAMPLE_MS) {
      turn.identity();
      zoom = 1;
      if (elapsed < PAUSE_MS) {
        const steps = lookAheadMs / elapsed;
        from.copy(last).normalize();
        to.copy(position).normalize();
        axis.crossVectors(from, to);
        if (axis.lengthSq() > 0) {
          turn.setFromAxisAngle(axis.normalize(), Math.min(MAX_TURN, from.angleTo(to) * steps));
        }
        zoom = (position.length() / last.length()) ** steps;
      }
      last.copy(position);
      lastAt = now;
    }
    return ahead
      .copy(position)
      .applyQuaternion(turn)
      .multiplyScalar(zoom)
      .clampLength(limits.closest, limits.furthest);
  };
}
