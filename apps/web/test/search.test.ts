import { expect, test } from "vitest";
import { callsignAt, flightAt, indexOfAddress, titleOf } from "../lib/flight-book.ts";
import { brightness, type Filter, passing, search } from "../lib/search.ts";
import { snapshotOf } from "./aircraft.ts";
import { bookOf } from "./book.ts";

const book = bookOf(
  ["UAE412", "DXB", "JFK"],
  ["UAE41", "JFK", "DXB"],
  ["AFR008", "CDG", "JFK"],
  ["VLG400A", "CDG", "GRU"],
  ["EKX412"],
  ["EZY12"],
  ["N123AB"],
  [""],
);
const find = (typed: string) => {
  const { flights, airlines, airports } = search(book, typed);
  return [
    ...flights.map(({ callsign }) => callsign),
    ...airlines.map(({ airline, count }) => `${airline.name} ${count}`),
    ...airports.map((match) => `${match.airport.iata} ${match.count}`),
  ];
};

test("a callsign, or how it starts", () => {
  expect(find("UAE412")).toEqual(["UAE412"]);
  expect(find("uae4")).toEqual(["UAE41", "UAE412"]);
  expect(find("n123")).toEqual(["N123AB"]);
});

test("the number on a ticket, for every airline that shares its two letters", () => {
  expect(find("EK412")).toEqual(["EKX412", "UAE412"]);
  expect(find("ek 0412")).toEqual(["EKX412", "UAE412"]);
  expect(find("AF8"), "filed as AFR008").toEqual(["AFR008"]);
  expect(find("AF008")).toEqual(["AFR008"]);
  expect(find("U212"), "a code with a digit").toEqual(["EZY12"]);
});

test("an airline, by either code or by name", () => {
  expect(find("EK").filter((match) => match.startsWith("Emirates"))).toEqual(["Emirates 2"]);
  expect(find("Emirates")).toEqual(["Emirates 2"]);
  expect(find("france"), "a later word").toEqual(["Air France 1"]);
  expect(find("air fr")).toEqual(["Air France 1"]);
});

test("an airport, by either code, by city or by name", () => {
  expect(find("JFK")).toEqual(["JFK 3"]);
  expect(find("kjfk")).toEqual(["JFK 3"]);
  expect(find("new york")).toEqual(["JFK 3"]);
  expect(find("sao"), "without the accent").toEqual(["GRU 1"]);
  expect(find("de gaulle")).toEqual(["CDG 2"]);
  expect(find("omd")).toEqual(["DXB 2"]);
  expect(find("om"), "only the country").toEqual([]);
});

test("nothing typed finds nothing, and neither does nonsense", () => {
  expect(find("  ")).toEqual([]);
  expect(find("zzz")).toEqual([]);
});

test("filters by airline, or by airport in one direction or both", () => {
  const names = (filter: Filter) => passing(book, filter).map((i) => callsignAt(book, i));
  const [emirates] = search(book, "emirates").airlines;
  const [jfk] = search(book, "jfk").airports;
  if (!emirates || !jfk) throw new Error("Not found");
  expect(names({ by: "airline", airline: emirates.airline })).toEqual(["UAE412", "UAE41"]);
  const at = (direction: "from" | "to" | "either"): Filter => ({
    by: "airport",
    airport: jfk.airport,
    direction,
  });
  expect(names(at("from"))).toEqual(["UAE41"]);
  expect(names(at("to"))).toEqual(["UAE412", "AFR008"]);
  expect(names(at("either"))).toEqual(["UAE412", "UAE41", "AFR008"]);
});

test("a filter from an older version finds nothing once its airline is gone", () => {
  const gone = { icao: "XYZ", iata: null, name: "Gone" };
  expect(passing(book, { by: "airline", airline: gone })).toEqual([]);
});

test("fades who doesn't match, by address, because a newer snapshot has another order", () => {
  const addresses = ["000002", "000003", "000006", "00000a"];
  const snapshot = snapshotOf(1_096, ...addresses.map((icao24) => ({ icao24 })));
  const filter: Filter = { by: "airline", airline: { icao: "UAE", iata: "EK", name: "Emirates" } };
  expect([...brightness(snapshot, book, null, null)]).toEqual([1, 1, 1, 1]);
  expect([...brightness(snapshot, book, filter, null)]).toEqual([1, 0, 0, 0]);
  expect([...brightness(snapshot, book, filter, 6)], "the chosen one never fades").toEqual([1, 0, 1, 0]);
});

test("finds an aircraft by its address", () => {
  expect([1, 5, 8].map((address) => indexOfAddress(book.addresses, address))).toEqual([0, 4, 7]);
  expect([0, 9].map((address) => indexOfAddress(book.addresses, address))).toEqual([-1, -1]);
  expect(indexOfAddress(new Uint8Array(), 1)).toBe(-1);
});

test("a title is the flight number, the callsign or the address", () => {
  expect(Array.from({ length: book.count }, (_, i) => titleOf(flightAt(book, i)))).toEqual([
    "EK412",
    "EK41",
    "AF8",
    "VLG400A",
    "EK412",
    "U212",
    "N123AB",
    "000008",
  ]);
});
