import type { Airport, SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import { legBeingFlown } from "../src/business/modules/flights/legs.ts";

const airport = (iata: string, latitude: number, longitude: number): Airport => ({
  icao: iata,
  iata,
  name: iata,
  city: iata,
  latitude,
  longitude,
});
const DXB = airport("DXB", 25.25, 55.36);
const SYD = airport("SYD", -33.95, 151.18);
const CHC = airport("CHC", -43.49, 172.53);

const flying = (latitude: number, longitude: number, headingDegrees: number, onGround = false) =>
  ({ latitude, longitude, headingDegrees, onGround }) as SnapshotAircraft;
const legOf = (stops: Airport[], aircraft: SnapshotAircraft) => {
  const leg = legBeingFlown(stops, aircraft);
  return leg && `${leg.from.iata}-${leg.to.iata}`;
};

test("finds the leg of a flight with stops", () => {
  expect(legOf([DXB, SYD, CHC], flying(5, 95, 130)), "over the Indian Ocean").toBe("DXB-SYD");
  expect(legOf([DXB, SYD, CHC], flying(-39, 161, 125)), "over the Tasman Sea").toBe("SYD-CHC");
});

test("out and back under one callsign, the heading decides", () => {
  expect(legOf([DXB, SYD, DXB], flying(5, 95, 130))).toBe("DXB-SYD");
  expect(legOf([DXB, SYD, DXB], flying(5, 95, 310))).toBe("SYD-DXB");
});

test("a route that the aircraft can't be on is not shown", () => {
  expect(legOf([DXB, SYD], flying(50, 8, 130)), "over Germany").toBeNull();
  expect(legOf([DXB, SYD], flying(5, 95, 310)), "on the way back").toBeNull();
  expect(legOf([DXB], flying(25, 55, 0)), "a route with one airport").toBeNull();
  expect(legOf([], flying(25, 55, 0))).toBeNull();
});

test("turning to land or parked at the gate is no reason to doubt the route", () => {
  expect(legOf([DXB, SYD], flying(-33.5, 151.5, 10))).toBe("DXB-SYD");
  expect(legOf([DXB, SYD], flying(-33.95, 151.18, 300, true))).toBe("DXB-SYD");
});

test("works across the date line", () => {
  const [AKL, LAX] = [airport("AKL", -37.01, 174.79), airport("LAX", 33.94, -118.41)];
  expect(legOf([AKL, LAX], flying(-20, -168, 45))).toBe("AKL-LAX");
});
