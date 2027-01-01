import { z } from "zod";

/** Everything the web app and the API must agree on lives in this package. */

export type { SnapshotAircraft } from "./aircraft.ts";
export { CALLSIGN_LENGTH, encodeCallsigns, readCallsigns } from "./callsigns.ts";
export {
  type AircraftDetails,
  type Airline,
  type Airport,
  aircraftDetailsSchema,
  airlineCodeOf,
  type FlightTable,
  flightTableSchema,
  UNKNOWN_AIRPORT,
  withoutLeadingZeros,
} from "./flights.ts";
export {
  aircraftAt,
  encodeSnapshot,
  KNOTS_PER_STEP,
  LATITUDE_STEPS,
  LONGITUDE_STEPS,
  read3,
  readSnapshot,
  type Snapshot,
} from "./snapshot.ts";

export const statusSchema = z.object({
  database: z.enum(["up", "down"]),
  polling: z.object({
    creditsPerDay: z.number().int().positive(),
    creditsPerPoll: z.number().int().positive(),
    /** Seconds between upstream polls if someone watches all day. The same for 1 viewer or 1,000,000. */
    secondsBetweenPolls: z.number().positive(),
  }),
});

export type Status = z.infer<typeof statusSchema>;

export const liveSchema = z.object({
  /** Names the snapshot to fetch. A version's content never changes, and newer versions are higher. */
  version: z.number().int().positive(),
  /** Unix seconds. */
  observedAt: z.number().int().positive(),
  /** Unix seconds. Asking again before this finds nothing new. */
  nextUpdateAt: z.number().int().positive(),
  /** When the API gave this answer, in Unix seconds with fractions. A cache may have held it since. */
  answeredAt: z.number().positive(),
  /** Shown to visitors: simulated flights must never pass for real ones, and real data needs attribution. */
  source: z.enum(["simulated", "opensky", "adsblol"]),
});

export type Live = z.infer<typeof liveSchema>;

/** An older picture that is kept outside the database, for when nothing else can be had. */
export const spareSchema = z.object({
  live: liveSchema,
  /** The snapshot, in base64. */
  world: z.base64(),
});

export type Spare = z.infer<typeof spareSchema>;
