import type { Airport, SnapshotAircraft } from "@flight-tracker/contracts";
import { kilometresBetween, pointAt } from "./great-circle.ts";

const KM_PER_KNOT_HOUR = 1.852;
/** Slower than this it is taking off, landing or taxiing, and its speed says nothing about the rest of the way. */
const CRUISING_KNOTS = 150;

export type Progress = {
  /** From 0 at the origin to 1 at the destination. */
  share: number;
  /** An estimate from the distance left and the speed now. Null on the ground and while it is slow. */
  minutesLeft: number | null;
};

export function progressOf(aircraft: SnapshotAircraft, from: Airport, to: Airport): Progress {
  const here = pointAt(aircraft);
  const [since, left] = [kilometresBetween(pointAt(from), here), kilometresBetween(here, pointAt(to))];
  const cruising = !aircraft.onGround && aircraft.groundSpeedKnots >= CRUISING_KNOTS;
  return {
    share: since + left > 0 ? since / (since + left) : 0,
    minutesLeft: cruising ? Math.round((left / (aircraft.groundSpeedKnots * KM_PER_KNOT_HOUR)) * 60) : null,
  };
}

/** 5 h 57 min */
export function inHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
