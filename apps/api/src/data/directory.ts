import type { Airline, Airport } from "@flight-tracker/contracts";

export type KnownAircraft = { registration: string | null; type: string | null };

/** Who flies where, and in what. Answers from what we hold ourselves, so asking costs nothing upstream. */
export type Directory = {
  /** False until there are routes to look in. Before that, finding nothing would mean nothing. */
  ready(): Promise<boolean>;
  airlines(codes: readonly string[]): Promise<Airline[]>;
  airports(codes: readonly string[]): Promise<Airport[]>;
  /** The airports each flight calls at, in order, by callsign without leading zeros. */
  routes(callsigns: readonly string[]): Promise<Map<string, readonly string[]>>;
  aircraft(icao24: string): Promise<KnownAircraft | null>;
};

/** One table of the directory, as its publisher offers it. */
export type DirectoryFile<Name extends string = string> = {
  name: Name;
  /** How long one download is good for. */
  days: number;
  /** In batches, because the largest has 650,000 rows. */
  rows(signal: AbortSignal): AsyncIterable<(string | null)[][]>;
};
