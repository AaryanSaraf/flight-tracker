import type { AircraftDetails } from "@flight-tracker/contracts";
import type { TrackStore } from "../../data/track-store.ts";
import type { Airspace } from "../modules/airspace/index.ts";
import type { Flights } from "../modules/flights/index.ts";

export type FlightService = {
  /** Null if we know nothing about it. */
  aircraft(icao24: string): Promise<AircraftDetails | null>;
};

/** Joins where an aircraft is with who it is. */
export function createFlightService(deps: {
  source: string;
  airspace: Pick<Airspace, "aircraft">;
  flights: Pick<Flights, "aircraft" | "stops">;
  tracks: Pick<TrackStore, "find">;
}): FlightService {
  const { source, airspace, flights, tracks } = deps;
  return {
    async aircraft(icao24) {
      const [path, known, flying] = await Promise.all([
        tracks.find(source, icao24),
        flights.aircraft(icao24),
        airspace.aircraft(icao24),
      ]);
      if (!path && !known) return null;
      const stops = flying ? await flights.stops(flying, flying.callsign) : [];
      return { registration: null, type: null, ...known, path: path ?? [], stops };
    },
  };
}
