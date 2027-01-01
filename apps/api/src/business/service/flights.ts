import { type AircraftDetails, aircraftAt } from "@flight-tracker/contracts";
import { type Airspace, type SharedFile, share, type Version } from "../modules/airspace/index.ts";
import type { Flights } from "../modules/flights/index.ts";

export type FlightService = {
  /** Null if there is no such version. "later" while we have no routes yet. */
  flights(version: number): Promise<SharedFile | null | "later">;
  /** Null if we know nothing about it. Not complete if the database couldn't be asked just now. */
  aircraft(icao24: string): Promise<{ details: AircraftDetails; complete: boolean } | null>;
};

/** Joins where aircraft are with who they are. */
export function createFlightService(deps: { airspace: Airspace; flights: Flights }): FlightService {
  const { airspace, flights } = deps;
  /** Made when somebody first asks for it, and then shared, also by those who asked in the meantime. */
  const files = new WeakMap<Version, Promise<SharedFile | "later">>();

  async function build({ world, callsigns }: Version): Promise<SharedFile | "later"> {
    const aircraft = Array.from({ length: world.count }, (_, i) => aircraftAt(world, i));
    const table = await flights.describe(aircraft, callsigns);
    return table ? share(new TextEncoder().encode(JSON.stringify(table))) : "later";
  }

  return {
    async flights(number) {
      const version = airspace.find(number);
      if (!version) return null;
      const known = files.get(version);
      if (known) return known;
      const file = build(version);
      files.set(version, file);
      // Only a finished table is worth keeping.
      const forget = () => files.delete(version);
      file.then((result) => result === "later" && forget(), forget);
      return file;
    },

    async aircraft(icao24) {
      const path = airspace.path(icao24);
      const flying = airspace.aircraft(icao24);
      const [known, stops] = await Promise.allSettled([
        flights.aircraft(icao24),
        flying ? flights.stops(flying, flying.callsign) : [],
      ]);
      // Without a path there is nothing left to show.
      if (known.status === "rejected" && !path) throw known.reason;
      const aircraft = known.status === "fulfilled" ? known.value : null;
      if (!path && !aircraft) return null;
      return {
        details: {
          registration: null,
          type: null,
          ...aircraft,
          path: path ?? [],
          stops: stops.status === "fulfilled" ? stops.value : [],
        },
        complete: known.status === "fulfilled" && stops.status === "fulfilled",
      };
    },
  };
}
