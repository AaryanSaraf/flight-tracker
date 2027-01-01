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
import { createMemory } from "./memory.ts";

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
  const byCode = <One extends { icao: string }>(all: readonly One[]) =>
    new Map(all.map((one) => [one.icao, one]));
  const airlines = createMemory(async (codes) => byCode(await directory.airlines(codes)));
  const airports = createMemory(async (codes) => byCode(await directory.airports(codes)));
  const routes = createMemory(directory.routes);
  let ready = false;

  return {
    aircraft: directory.aircraft,

    async stops(aircraft, callsign) {
      const number = withoutLeadingZeros(callsign);
      if (!number) return [];
      const codes = routes.peek(number) ?? (await directory.routes([number])).get(number) ?? [];
      const remembered = codes.flatMap((code) => airports.peek(code) ?? []);
      const found = byCode(remembered.length === codes.length ? remembered : await directory.airports(codes));
      const stops = codes.flatMap((code) => found.get(code) ?? []);
      return legBeingFlown(stops, aircraft) ? stops : [];
    },

    async describe(aircraft, callsigns) {
      ready ||= await directory.ready();
      if (!ready) return null;
      const numbers = callsigns.map(withoutLeadingZeros);
      const [flying, route] = await Promise.all([
        airlines.recall(callsigns.flatMap((callsign) => airlineCodeOf(callsign) ?? [])),
        routes.recall(numbers.filter(Boolean)),
      ]);
      const stop = await airports.recall([...route.values()].flatMap((codes) => codes ?? []));

      const inUse: Airport[] = [];
      const positions = new Map<string, number>();
      const positionOf = (airport: Airport) => {
        const known = positions.get(airport.icao);
        if (known !== undefined) return known;
        positions.set(airport.icao, inUse.length);
        return inUse.push(airport) - 1;
      };

      const legs = aircraft.map((one, i) => {
        const codes = route.get(numbers[i] ?? "") ?? [];
        return legBeingFlown(
          codes.flatMap((code) => stop.get(code) ?? []),
          one,
        );
      });
      return {
        airlines: [...flying.values()].filter((airline) => airline !== null),
        from: legs.map((leg) => (leg ? positionOf(leg.from) : UNKNOWN_AIRPORT)),
        to: legs.map((leg) => (leg ? positionOf(leg.to) : UNKNOWN_AIRPORT)),
        airports: inUse,
      };
    },
  };
}
