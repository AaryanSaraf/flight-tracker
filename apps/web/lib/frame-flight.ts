import { Quaternion, Vector3 } from "three";
import type { Point } from "./great-circle.ts";

/** In Earth radii: always nearer than the opening view, and never so near that the surroundings are lost. */
const [CLOSEST, FURTHEST] = [1.45, 2.25];
/** How much of the view, from its middle to its nearest edge, the route may fill. */
const FILLED = 0.8;
/** How far from the middle a flight may be when its route is too long to see at once. */
const OFF_CENTRE = 0.35;

/** Where to look from: a place on a sphere of radius 1 to have below, and how many Earth radii from its centre. */
export type Look = { above: Point; distance: number };

/**
 * From where a flight and its whole route are in view, as close as possible.
 * For a route that is too long, it keeps the flight in view, and as much of the route as it can.
 */
export function frameFlight(
  here: Point,
  ends: readonly [from: Point, to: Point] | null,
  view: { fovDegrees: number; aspect: number },
): Look {
  const flight = new Vector3(...here);
  if (!ends) return { above: here, distance: CLOSEST };
  const [from, to] = ends.map((end) => new Vector3(...end)) as [Vector3, Vector3];
  const middle = from.clone().add(to);
  // Opposite ends of the Earth have no middle.
  if (middle.lengthSq() < 1e-6) middle.copy(flight);
  middle.normalize();

  const edge = Math.tan((view.fovDegrees * Math.PI) / 360) * Math.min(1, view.aspect) * FILLED;
  const needed = Math.max(
    ...[flight, from, to].map((place) => {
      const angle = place.angleTo(middle);
      return Math.cos(angle) + Math.sin(angle) / edge;
    }),
  );
  if (needed <= FURTHEST) return { above: middle.toArray(), distance: Math.max(CLOSEST, needed) };

  const away = flight.angleTo(middle);
  const turn = new Quaternion().setFromUnitVectors(flight, middle);
  const share = away > 0 ? Math.min(1, OFF_CENTRE / away) : 0;
  return {
    above: flight.applyQuaternion(new Quaternion().slerp(turn, share)).toArray(),
    distance: FURTHEST,
  };
}
