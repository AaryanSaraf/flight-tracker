import type { Airport, SnapshotAircraft } from "@flight-tracker/contracts";

type Point = { latitude: number; longitude: number };
export type Leg = { from: Airport; to: Airport };

const EARTH_KM = 6_371;
const RADIANS = Math.PI / 180;

/** Kilometres of extra way that count as much as flying one degree in the wrong direction. */
const KM_PER_DEGREE = 5;
/** How much further than the direct way an aircraft may have gone, as a share of it. Weather costs a few %. */
const LARGEST_DETOUR = 0.3;
/** Short flights mostly consist of take-off and landing, which take a few turns. */
const SHORTEST_KM = 200;
/** Within this distance of an airport, the heading says little about where somebody is going. */
const MANOEUVRING_KM = 200;

function kilometresBetween(a: Point, b: Point): number {
  const [from, to] = [a.latitude * RADIANS, b.latitude * RADIANS];
  const across = Math.sin(((b.longitude - a.longitude) * RADIANS) / 2) ** 2;
  const half = Math.sin((to - from) / 2) ** 2 + Math.cos(from) * Math.cos(to) * across;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(half)));
}

function bearing(a: Point, b: Point): number {
  const [from, to] = [a.latitude * RADIANS, b.latitude * RADIANS];
  const turn = (b.longitude - a.longitude) * RADIANS;
  const east = Math.sin(turn) * Math.cos(to);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(turn);
  return Math.atan2(east, north) / RADIANS;
}

/** From 0 for straight towards it, to 180 for straight away from it. */
function degreesOff(aircraft: SnapshotAircraft, target: Point): number {
  const difference = aircraft.headingDegrees - bearing(aircraft, target);
  return Math.abs(((((difference + 180) % 360) + 360) % 360) - 180);
}

/**
 * Which part of its route an aircraft is on. Null if it can't be on any of them: about 1 in 20 listed routes
 * is out of date, and no route is better than a wrong one. docs/PERF.md has the numbers.
 */
export function legBeingFlown(stops: readonly Airport[], aircraft: SnapshotAircraft): Leg | null {
  let best: { leg: Leg; score: number } | undefined;
  for (const [i, from] of stops.entries()) {
    const to = stops[i + 1];
    if (!to) break;
    const [since, left] = [kilometresBetween(from, aircraft), kilometresBetween(aircraft, to)];
    const direct = kilometresBetween(from, to);
    const detour = since + left - direct;
    const off = aircraft.onGround ? 0 : degreesOff(aircraft, to);
    const wrongWay = off > 90 && Math.min(since, left) > MANOEUVRING_KM;
    if (wrongWay || detour > LARGEST_DETOUR * Math.max(SHORTEST_KM, direct)) continue;
    const score = detour + off * KM_PER_DEGREE;
    if (!best || score < best.score) best = { leg: { from, to }, score };
  }
  return best?.leg ?? null;
}
