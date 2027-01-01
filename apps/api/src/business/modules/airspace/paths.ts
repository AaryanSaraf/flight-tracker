import type { SnapshotAircraft } from "@flight-tracker/contracts";

export type Path = [latitude: number, longitude: number][];

/** Between two points this far apart nothing is lost by leaving out the ones in between, if it flew straight. */
const SPARSE_SECONDS = 5 * 60;
const TURN_DEGREES = 5;
/** After this long out of sight, it may have landed, so the path starts again. */
const GAP_SECONDS = 15 * 60;

type Track = { points: Path; lastKept: { at: number; heading: number }; lastSeen: number };

/**
 * Where each aircraft has been, from the pictures we get anyway. Asking a provider for its path would cost
 * something for every visitor's click. In return, a path starts when we first saw the aircraft.
 */
export function createPaths() {
  const tracks = new Map<string, Track>();

  return {
    /** Everyone seen at that time, in Unix seconds, including those on the ground. */
    add(now: number, aircraft: readonly SnapshotAircraft[]) {
      for (const { icao24, latitude, longitude, headingDegrees: heading, onGround } of aircraft) {
        const track = tracks.get(icao24);
        const point: Path[number] = [Number(latitude.toFixed(3)), Number(longitude.toFixed(3))];
        // On the ground a flight is over, or hasn't begun.
        if (!track || onGround || now - track.lastSeen > GAP_SECONDS) {
          tracks.set(icao24, { points: [point], lastKept: { at: now, heading }, lastSeen: now });
          continue;
        }
        track.lastSeen = now;
        const turned = Math.abs(((heading - track.lastKept.heading + 540) % 360) - 180);
        if (now - track.lastKept.at < SPARSE_SECONDS && turned < TURN_DEGREES) continue;
        track.points.push(point);
        track.lastKept = { at: now, heading };
      }
      for (const [icao24, { lastSeen }] of tracks) {
        if (now - lastSeen > GAP_SECONDS) tracks.delete(icao24);
      }
    },
    find: (icao24: string): Path | null => tracks.get(icao24)?.points ?? null,
  };
}
