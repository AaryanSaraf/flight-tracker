import {
  type Airport,
  airlineCodeOf,
  type FlightTable,
  type SnapshotAircraft,
  UNKNOWN_AIRPORT,
  withoutLeadingZeros,
} from "@flight-tracker/contracts";
import type { Directory, KnownAircraft } from "../../../data/directory.ts";
import { legBeingFlown } from "./legs.ts";

export { createRefresh, type Refresh } from "./refresh.ts";

export type Flights = {
  /** Who each of these aircraft is. Null while we have no routes yet. */
  describe(aircraft: readonly SnapshotAircraft[], callsigns: readonly string[]): Promise<FlightTable | null>;
  aircraft(icao24: string): Promise<KnownAircraft | null>;
  /** Every airport its flight calls at, in order. Empty if that isn't known, or can't be right. */
  stops(aircraft: SnapshotAircraft, callsign: string): Promise<Airport[]>;
};

/** Answers from our own copy of the directory, and never asks anyone outside. */
export function createFlights({ directory }: { directory: Directory }): Flights {
  /** For each callsign, in the same order. */
  async function stopsOf(callsigns: readonly string[]): Promise<Airport[][]> {
    const numbers = callsigns.map(withoutLeadingZeros);
    const routes = await directory.routes([...new Set(numbers.filter(Boolean))]);
    const airports = await directory.airports([...new Set([...routes.values()].flat())]);
    const byCode = new Map(airports.map((airport) => [airport.icao, airport]));
    return numbers.map((number) => (routes.get(number) ?? []).flatMap((code) => byCode.get(code) ?? []));
  }

  return {
    aircraft: directory.aircraft,

    async stops(aircraft, callsign) {
      const [stops = []] = await stopsOf([callsign]);
      return legBeingFlown(stops, aircraft) ? stops : [];
    },

    async describe(aircraft, callsigns) {
      if (!(await directory.ready())) return null;
      const [airlines, stops] = await Promise.all([
        directory.airlines([...new Set(callsigns.flatMap((callsign) => airlineCodeOf(callsign) ?? []))]),
        stopsOf(callsigns),
      ]);

      const airports: Airport[] = [];
      const positions = new Map<Airport, number>();
      const positionOf = (airport: Airport) => {
        const known = positions.get(airport);
        if (known !== undefined) return known;
        positions.set(airport, airports.length);
        return airports.push(airport) - 1;
      };

      const legs = aircraft.map((one, i) => legBeingFlown(stops[i] ?? [], one));
      return {
        airlines,
        from: legs.map((leg) => (leg ? positionOf(leg.from) : UNKNOWN_AIRPORT)),
        to: legs.map((leg) => (leg ? positionOf(leg.to) : UNKNOWN_AIRPORT)),
        airports,
      };
    },
  };
}
