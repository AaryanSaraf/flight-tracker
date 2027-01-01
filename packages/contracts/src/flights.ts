import { z } from "zod";

const airlineSchema = z.object({
  /** Three letters, and the start of its callsigns. */
  icao: z.string(),
  /** Two letters or digits, and the start of its flight numbers. Several airlines can share one. */
  iata: z.string().nullable(),
  name: z.string(),
});

const airportSchema = z.object({
  /** Usually four letters. */
  icao: z.string(),
  /** The three letters on a ticket. */
  iata: z.string().nullable(),
  name: z.string(),
  city: z.string(),
  latitude: z.number(),
  longitude: z.number(),
});

export type Airline = z.infer<typeof airlineSchema>;
export type Airport = z.infer<typeof airportSchema>;

export const UNKNOWN_AIRPORT = -1;

/** What is known about the flights of one version, for search and the list. */
export const flightTableSchema = z.object({
  /** Only those with an aircraft in this version. The same goes for the airports. */
  airlines: z.array(airlineSchema),
  airports: z.array(airportSchema),
  /** For each aircraft, in the order of the snapshot, a position in `airports`, or UNKNOWN_AIRPORT. */
  from: z.array(z.number().int()),
  to: z.array(z.number().int()),
});

export type FlightTable = z.infer<typeof flightTableSchema>;

/** What the snapshot leaves out about one aircraft, for its card. */
export const aircraftDetailsSchema = z.object({
  registration: z.string().nullable(),
  /** Such as "BOEING 777-300ER". */
  type: z.string().nullable(),
  /** Where we have seen it on this flight, oldest first, as latitude and longitude. */
  path: z.array(z.tuple([z.number(), z.number()])),
  /** Every airport its flight calls at, in order. Usually two, and none if the route isn't known. */
  stops: z.array(airportSchema),
});

export type AircraftDetails = z.infer<typeof aircraftDetailsSchema>;

/** The airline's three letters, if this is an airline's callsign. Private aircraft send their registration. */
export function airlineCodeOf(callsign: string): string | null {
  return /^([A-Z]{3})\d/.exec(callsign)?.[1] ?? null;
}

/** AFR008 and AFR8 are the same flight, and lists of routes have only one of them. */
export function withoutLeadingZeros(callsign: string): string {
  return callsign.replace(/^([A-Z]{3})0+(?=\d)/, "$1");
}
