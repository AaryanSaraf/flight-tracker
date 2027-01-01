import { z } from "zod";
import type { Database } from "./database.ts";

export type Path = [latitude: number, longitude: number][];

/** What a path is made of. `heading` is in degrees. */
export type Sighting = {
  icao24: string;
  latitude: number;
  longitude: number;
  headingDegrees: number;
  onGround: boolean;
};

/**
 * Where each aircraft has been, from the pictures we get anyway. Asking a provider for its path would cost
 * something for every visitor's click. In return, a path starts when we first saw the aircraft.
 */
export type TrackStore = {
  /** Everyone seen at that time, in Unix seconds, including those on the ground. */
  add(source: string, now: number, seen: readonly Sighting[]): Promise<void>;
  /** Its current flight, oldest first. Null if we haven't seen it lately. */
  find(source: string, icao24: string): Promise<Path | null>;
};

/** Between two points this far apart nothing is lost by leaving out the ones in between, if it flew straight. */
const SPARSE_SECONDS = 5 * 60;
const TURN_DEGREES = 5;
/**
 * After this long without a new point, it may have landed, so the path starts again. While we see it, a point
 * is added every 5 minutes, so it was out of sight for 15 minutes of this.
 */
const GAP_SECONDS = 20 * 60;

const trackRow = z.object({ points: z.array(z.tuple([z.number(), z.number()])) });

export function createTrackStore({ query }: Pick<Database, "query">): TrackStore {
  return {
    async add(source, now, seen) {
      const ago = (seconds: number) => new Date((now - seconds) * 1_000);
      // The rules are here and not in TypeScript, because reading 10,000 paths back for every picture would be
      // most of what the database sends. Only rows that get a point are written.
      await query(
        `insert into track (source, icao24, points, kept_at, heading)
         select $1, seen.icao24,
           case when track.icao24 is null or seen.on_ground or track.kept_at < $8
             then array[array[seen.latitude, seen.longitude]]
             else track.points || array[array[seen.latitude, seen.longitude]] end,
           $2::timestamptz, seen.heading
         from unnest($3::text[], $4::real[], $5::real[], $6::real[], $7::boolean[])
           as seen (icao24, latitude, longitude, heading, on_ground)
         left join track on track.source = $1 and track.icao24 = seen.icao24
         where track.icao24 is null or seen.on_ground
           or track.kept_at <= $9
           or abs((seen.heading - track.heading + 540)::numeric % 360 - 180) >= $10
         on conflict (source, icao24) do update set
           points = excluded.points, kept_at = excluded.kept_at, heading = excluded.heading`,
        [
          source,
          new Date(now * 1_000),
          seen.map((one) => one.icao24),
          seen.map((one) => one.latitude.toFixed(3)),
          seen.map((one) => one.longitude.toFixed(3)),
          seen.map((one) => one.headingDegrees),
          seen.map((one) => one.onGround),
          ago(GAP_SECONDS),
          ago(SPARSE_SECONDS),
          TURN_DEGREES,
        ],
      );
      await query("delete from track where source = $1 and kept_at < $2", [source, ago(GAP_SECONDS)]);
    },

    async find(source, icao24) {
      const [row] = await query("select points from track where source = $1 and icao24 = $2", [
        source,
        icao24,
      ]);
      return row ? trackRow.parse(row).points : null;
    },
  };
}
