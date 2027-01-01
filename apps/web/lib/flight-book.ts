import {
  type Airline,
  type Airport,
  airlineCodeOf,
  CALLSIGN_LENGTH,
  type FlightTable,
  read3,
  type Snapshot,
  withoutLeadingZeros,
} from "@flight-tracker/contracts";

/**
 * Who is in the air, to look things up in. In the order of its version's aircraft, and still good for the
 * versions after it, because callsigns rarely change in flight.
 */
export type FlightBook = {
  version: number;
  count: number;
  /** The snapshot's own column. */
  addresses: Uint8Array;
  /** All of them in one text, CALLSIGN_LENGTH letters each. */
  callsigns: string;
  airlines: readonly Airline[];
  airports: readonly Airport[];
  /** For each aircraft, a position in `airlines` or `airports`. Below 0 means unknown. */
  airline: Int16Array;
  from: Int16Array;
  to: Int16Array;
};

/** One flight in words, made for those on the screen only. */
export type Flight = {
  /** The aircraft's address, which stays the same from one version to the next. */
  address: number;
  /** Empty if the aircraft sends none. */
  callsign: string;
  airline: Airline | null;
  /** The number on a ticket, such as EK412. Null for callsigns with letters in them, which usually differ. */
  flightNumber: string | null;
  from: Airport | null;
  to: Airport | null;
};

export function createFlightBook(
  version: number,
  snapshot: Snapshot,
  callsigns: Uint8Array,
  table: FlightTable,
): FlightBook {
  const letters = new TextDecoder("latin1").decode(callsigns);
  const positions = new Map(table.airlines.map(({ icao }, position) => [icao, position]));
  const airline = new Int16Array(snapshot.count);
  for (let i = 0; i < snapshot.count; i++) {
    const code = airlineCodeOf(letters.slice(CALLSIGN_LENGTH * i, CALLSIGN_LENGTH * (i + 1)));
    airline[i] = positions.get(code ?? "") ?? -1;
  }
  return {
    version,
    count: snapshot.count,
    addresses: snapshot.columns.address,
    callsigns: letters,
    airlines: table.airlines,
    airports: table.airports,
    airline,
    from: Int16Array.from(table.from),
    to: Int16Array.from(table.to),
  };
}

export const callsignAt = ({ callsigns }: FlightBook, index: number) =>
  callsigns.slice(CALLSIGN_LENGTH * index, CALLSIGN_LENGTH * (index + 1)).trimEnd();

/** EK412, from the callsign UAE412. */
export function flightNumberOf(callsign: string, airline: Airline | null | undefined): string | null {
  const number = airline?.iata && /^[A-Z]{3}(\d{1,4})$/.exec(withoutLeadingZeros(callsign))?.[1];
  return number ? airline.iata + number : null;
}

export function flightAt(book: FlightBook, index: number): Flight {
  const callsign = callsignAt(book, index);
  const airline = book.airlines[book.airline[index] ?? -1] ?? null;
  return {
    address: read3(book.addresses, index),
    callsign,
    airline,
    flightNumber: flightNumberOf(callsign, airline),
    from: book.airports[book.from[index] ?? -1] ?? null,
    to: book.airports[book.to[index] ?? -1] ?? null,
  };
}

/** Where an aircraft is in a column of addresses, which are always in rising order. -1 if it isn't there. */
export function indexOfAddress(addresses: Uint8Array, address: number): number {
  let [low, high] = [0, addresses.length / 3 - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    const found = read3(addresses, middle);
    if (found === address) return middle;
    if (found < address) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
}

export const toIcao24 = (address: number) => address.toString(16).padStart(6, "0");

/** What to call a flight: its number if we can tell, or else what the aircraft calls itself. */
export const titleOf = ({ flightNumber, callsign, address }: Flight): string =>
  flightNumber ?? (callsign || toIcao24(address).toUpperCase());
