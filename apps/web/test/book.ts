import {
  type Airline,
  type Airport,
  encodeCallsigns,
  encodeSnapshot,
  readSnapshot,
} from "@flight-tracker/contracts";
import { createFlightBook, type FlightBook } from "../lib/flight-book.ts";

const AIRLINES: Airline[] = [
  { icao: "UAE", iata: "EK", name: "Emirates" },
  { icao: "AFR", iata: "AF", name: "Air France" },
  { icao: "VLG", iata: "VY", name: "Vueling Airlines" },
  { icao: "EZY", iata: "U2", name: "easyJet" },
  // Shares its two letters with Emirates here, as 328 of the real codes do.
  { icao: "EKX", iata: "EK", name: "Another Airline" },
];
const airport = (iata: string, icao: string, city: string, name: string): Airport => ({
  iata,
  icao,
  city,
  name,
  latitude: 0,
  longitude: 0,
});
const AIRPORTS: Airport[] = [
  airport("DXB", "OMDB", "Dubai", "Dubai International Airport"),
  airport("JFK", "KJFK", "New York", "John F Kennedy International Airport"),
  airport("GRU", "SBGR", "São Paulo", "Guarulhos International Airport"),
  airport("CDG", "LFPG", "Paris", "Charles de Gaulle International Airport"),
];

/** Each flight as callsign, from and to. Their addresses count up from 1. */
export function bookOf(...flights: [callsign: string, from?: string, to?: string][]): FlightBook {
  const snapshot = readSnapshot(
    encodeSnapshot(
      1_000,
      flights.map((_, i) => ({
        icao24: (i + 1).toString(16).padStart(6, "0"),
        latitude: 0,
        longitude: 0,
        altitudeFeet: 30_000,
        headingDegrees: 0,
        groundSpeedKnots: 450,
        climbFeetPerMinute: 0,
        positionAgeSeconds: 0,
        onGround: false,
      })),
    ).buffer,
  );
  const position = (iata?: string) => AIRPORTS.findIndex((one) => one.iata === iata);
  return createFlightBook(1_000, snapshot, encodeCallsigns(flights.map(([callsign]) => callsign)), {
    airlines: AIRLINES,
    airports: AIRPORTS,
    from: flights.map(([, from]) => position(from)),
    to: flights.map(([, , to]) => position(to)),
  });
}
