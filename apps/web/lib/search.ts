import {
  type Airline,
  type Airport,
  read3,
  type Snapshot,
  withoutLeadingZeros,
} from "@flight-tracker/contracts";
import {
  callsignAt,
  type Flight,
  type FlightBook,
  flightAt,
  flightNumberOf,
  indexOfAddress,
} from "./flight-book.ts";

export type Direction = "either" | "from" | "to";

/** Which aircraft to keep bright. */
export type Filter =
  { by: "airline"; airline: Airline } | { by: "airport"; airport: Airport; direction: Direction };

export type Matches = {
  flights: Flight[];
  /** With how many of their aircraft are in the air, most first. */
  airlines: { airline: Airline; count: number }[];
  airports: { airport: Airport; count: number }[];
};

const SHOWN = 5;

/** São Paulo is found by "sao paulo" too. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** 3 for the whole of it, 2 for how it starts, 1 for how one of its words starts, 0 for no match. */
function closeness(typed: string, text: string): number {
  const inside = plain(text);
  if (inside === typed) return 3;
  if (inside.startsWith(typed)) return 2;
  return inside.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(typed)) ||
    (typed.includes(" ") && inside.includes(` ${typed}`))
    ? 1
    : 0;
}

/**
 * Codes are typed whole, or from the start, up to their last letter. Two letters of a four-letter code are
 * only its country: EK is Emirates, and not every airport in Denmark.
 */
function codeCloseness(typed: string, code: string | null): number {
  const inside = code?.toLowerCase();
  if (!inside) return 0;
  return inside === typed ? 4 : typed.length >= inside.length - 1 && inside.startsWith(typed) ? 1 : 0;
}

/** EK0412 and EK 412 are EK412. Airline codes may contain a digit, such as U2, so only the third place counts. */
function asFlight(typed: string): string {
  const joined = typed.replace(/\s/g, "").toUpperCase();
  return withoutLeadingZeros(joined).replace(/^([A-Z][A-Z\d]|\d[A-Z])0+(?=\d)/, "$1");
}

function findFlights(book: FlightBook, typed: string): Flight[] {
  const wanted = asFlight(typed);
  const found: { index: number; callsign: string; whole: boolean }[] = [];
  for (let index = 0; index < book.count; index++) {
    const callsign = withoutLeadingZeros(callsignAt(book, index));
    const number = flightNumberOf(callsign, book.airlines[book.airline[index] ?? -1]);
    if (!callsign.startsWith(wanted) && !number?.startsWith(wanted)) continue;
    found.push({ index, callsign, whole: callsign === wanted || number === wanted });
  }
  return found
    .sort(
      (a, b) =>
        Number(b.whole) - Number(a.whole) ||
        a.callsign.length - b.callsign.length ||
        (a.callsign < b.callsign ? -1 : 1),
    )
    .slice(0, SHOWN)
    .map(({ index }) => flightAt(book, index));
}

/** The closest matches, and among equals those with the most aircraft. */
function best<T>(all: readonly T[], counts: Uint16Array, score: (one: T) => number) {
  return all
    .map((one, i) => ({ one, count: counts[i] ?? 0, score: score(one) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, SHOWN);
}

/** Answers from what the browser already has, so typing sends nothing. */
export function search(book: FlightBook, input: string): Matches {
  const typed = plain(input.trim());
  if (!typed) return { flights: [], airlines: [], airports: [] };

  const airlines = new Uint16Array(book.airlines.length);
  const airports = new Uint16Array(book.airports.length);
  const count = (counts: Uint16Array, position = -1) => {
    if (position >= 0) counts[position] = (counts[position] ?? 0) + 1;
  };
  for (let i = 0; i < book.count; i++) {
    count(airlines, book.airline[i]);
    count(airports, book.from[i]);
    if (book.to[i] !== book.from[i]) count(airports, book.to[i]);
  }
  return {
    flights: findFlights(book, typed),
    airlines: best(book.airlines, airlines, ({ icao, iata, name }) =>
      Math.max(codeCloseness(typed, iata), codeCloseness(typed, icao), closeness(typed, name)),
    ).map(({ one, count }) => ({ airline: one, count })),
    airports: best(book.airports, airports, ({ icao, iata, name, city }) =>
      Math.max(
        codeCloseness(typed, iata),
        codeCloseness(typed, icao),
        closeness(typed, city),
        closeness(typed, name),
      ),
    ).map(({ one, count }) => ({ airport: one, count })),
  };
}

/** Positions of the aircraft that pass. By code, because every version numbers airlines and airports anew. */
export function passing(book: FlightBook, filter: Filter): number[] {
  const wanted = filter.by === "airline" ? filter.airline.icao : filter.airport.icao;
  const position = (filter.by === "airline" ? book.airlines : book.airports).findIndex(
    ({ icao }) => icao === wanted,
  );
  if (position < 0) return [];
  const columns =
    filter.by === "airline"
      ? [book.airline]
      : [filter.direction !== "to" && book.from, filter.direction !== "from" && book.to];
  const found: number[] = [];
  for (let i = 0; i < book.count; i++) {
    if (columns.some((column) => column && column[i] === position)) found.push(i);
  }
  return found;
}

/** For each aircraft 1 to keep it bright or 0 to fade it, in the order of `snapshot`. */
export function brightness(
  snapshot: Snapshot,
  book: FlightBook | null,
  filter: Filter | null,
  selected: number | null,
): Uint8Array<ArrayBuffer> {
  const bright = new Uint8Array(snapshot.count);
  if (!filter || !book) return bright.fill(1);
  const brighten = (address: number) => {
    const index = indexOfAddress(snapshot.columns.address, address);
    if (index >= 0) bright[index] = 1;
  };
  for (const index of passing(book, filter)) brighten(read3(book.addresses, index));
  if (selected !== null) brighten(selected);
  return bright;
}
