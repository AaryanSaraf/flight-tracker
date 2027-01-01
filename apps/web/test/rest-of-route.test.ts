import type { Airport } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { restOfRoute } from "../lib/rest-of-route.ts";

const airport = (icao: string): Airport => ({
  icao,
  iata: null,
  name: icao,
  city: icao,
  latitude: 0,
  longitude: 0,
});
/** Each airport is one letter. */
const rest = (route: string, [from = "", to = ""]: string) => {
  const { before, after } = restOfRoute([...route].map(airport), airport(from), airport(to));
  return [before, after].map((stops) => stops.map(({ icao }) => icao).join(""));
};

test("splits a route around the leg being flown, and both parts touch it", () => {
  expect(rest("ABC", "AB")).toEqual(["", "BC"]);
  expect(rest("ABC", "BC")).toEqual(["AB", ""]);
  expect(rest("ABCDE", "CD")).toEqual(["ABC", "DE"]);
  expect(rest("ABCA", "AB"), "a round trip").toEqual(["", "BCA"]);
});

test("a flight without stopovers has nothing else to show", () => {
  expect(rest("AB", "AB")).toEqual(["", ""]);
  expect(rest("ABA", "AB"), "out").toEqual(["", ""]);
  expect(rest("ABA", "BA"), "and back").toEqual(["", ""]);
});

test("a route without this leg belongs to another flight", () => {
  expect(rest("ABC", "AC")).toEqual(["", ""]);
  expect(restOfRoute([], null, null)).toEqual({ before: [], after: [] });
});
