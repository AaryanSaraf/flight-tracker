// Loaded before main.ts by load/run.ts. Stands in for everything outside, so the real program can run under
// load without the internet, and without spending credits.
import { gzipSync } from "node:zlib";
import { airlineCodeOf } from "@flight-tracker/contracts";
import { createSimulated, createSimulatedDirectory } from "../src/data/providers/simulated.ts";

const count = 10_000;
const METRES_PER_FOOT = 0.3048;
const METRES_PER_SECOND_PER_KNOT = 0.514444;

const sky = createSimulated({ count });
const directory = createSimulatedDirectory({ count });
const signal = new AbortController().signal;
const { aircraft } = await sky.fetchPositions(signal);
const callsigns = aircraft.map((one) => one.callsign).filter(Boolean);

/** So many credits that a new version comes every 5 seconds, the fastest we allow. Normally it takes 96. */
const PLENTY = { "x-rate-limit-remaining": "4000000" };

/** In OpenSky's own format. Everyone is in the air, because those on the ground wouldn't be sent on. */
async function states() {
  const { observedAt, aircraft } = await sky.fetchPositions(signal);
  return {
    time: observedAt,
    states: aircraft.map((one) => [
      one.icao24,
      one.callsign.padEnd(8),
      "Nowhere",
      observedAt - one.positionAgeSeconds,
      observedAt,
      one.longitude,
      one.latitude,
      (one.altitudeFeet ?? 30_000) * METRES_PER_FOOT,
      false,
      one.groundSpeedKnots * METRES_PER_SECOND_PER_KNOT,
      one.headingDegrees,
      0,
    ]),
  };
}

const quoted = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
const csv = (rows: unknown[][]) => rows.map((row) => row.map(quoted).join(",")).join("\n");

const files: Record<string, () => Promise<string>> = {
  "airlines.csv": async () => {
    const codes = [...new Set(callsigns.flatMap((callsign) => airlineCodeOf(callsign) ?? []))];
    const airlines = await directory.airlines(codes);
    return csv([
      ["Code", "Name", "ICAO", "IATA"],
      ...airlines.map(({ icao, iata, name }) => [icao, name, icao, iata]),
    ]);
  },
  "airports.csv.gz": async () => {
    const used = [...(await directory.routes(callsigns)).values()].flat();
    const airports = await directory.airports([...new Set(used)]);
    return csv([
      ["Code", "Name", "ICAO", "IATA", "Location", "CountryISO2", "Latitude", "Longitude"],
      ...airports.map((one) => [
        one.icao,
        one.name,
        one.icao,
        one.iata,
        one.city,
        "",
        one.latitude,
        one.longitude,
      ]),
    ]);
  },
  "routes.csv.gz": async () =>
    csv([
      ["Callsign", "Code", "Number", "AirlineCode", "AirportCodes"],
      ...[...(await directory.routes(callsigns))].map(([callsign, stops]) => [
        callsign,
        "",
        "",
        "",
        stops.join("-"),
      ]),
    ]),
  "aircraft.csv.gz": async () => {
    const known = await Promise.all(
      aircraft.map(async ({ icao24 }) => ({ icao24, ...(await directory.aircraft(icao24)) })),
    );
    return known.map((one) => [one.icao24, one.registration, "", "", one.type].join(";")).join("\n");
  },
};

globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/openid-connect/token"))
    return Response.json({ access_token: "invented", expires_in: 1_800 });
  if (url.endsWith("/states/all")) return Response.json(await states(), { headers: PLENTY });
  const file = files[url.split("/").at(-1) ?? ""];
  if (!file) throw new Error(`${url} isn't invented, and the load test never uses the internet`);
  const text = await file();
  return new Response(url.endsWith(".gz") ? gzipSync(text) : text);
};
