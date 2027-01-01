import {
  type Airport,
  aircraftAt,
  aircraftDetailsSchema,
  encodeSnapshot,
  type FlightTable,
  flightTableSchema,
  liveSchema,
  readCallsigns,
  readSnapshot,
} from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import type { Directory } from "../src/data/directory.ts";
import type { ReportedAircraft } from "../src/data/position-provider.ts";
import { createSimulated, createSimulatedDirectory } from "../src/data/providers/simulated.ts";
import { createTestApi } from "./support/api.ts";

const COUNT = 50;

/** An API with its first picture, whose directory also counts how often it is asked for routes. */
async function start(
  changes: (directory: Directory) => Partial<Directory> = () => ({}),
  aircraft?: ReportedAircraft[],
) {
  const asked = { routes: 0 };
  const simulated = createSimulatedDirectory({ count: COUNT });
  const changed = { ...simulated, ...changes(simulated) };
  const provider = createSimulated({ count: COUNT });
  const server = await createTestApi({
    provider: aircraft
      ? {
          ...provider,
          fetchPositions: async (signal) => ({ ...(await provider.fetchPositions(signal)), aircraft }),
        }
      : provider,
    directory: {
      ...changed,
      routes(callsigns) {
        asked.routes++;
        return changed.routes(callsigns);
      },
    },
  });
  await expect.poll(async () => (await server.inject("/v1/live")).statusCode).toBe(200);
  const { version } = liveSchema.parse((await server.inject("/v1/live")).json());
  return { server, asked, version, url: `/v1/snapshots/${version}/flights` };
}

test("says who every aircraft is, in the order of the snapshot", async () => {
  const { server, url } = await start();
  const response = await server.inject(url);
  expect(response.headers["cache-control"]).toContain("immutable");
  const table: FlightTable = flightTableSchema.parse(response.json());
  const world = readSnapshot(
    Uint8Array.from((await server.inject(url.replace("flights", "world"))).rawPayload).buffer,
  );
  const callsigns = readCallsigns(
    Uint8Array.from((await server.inject(url.replace("flights", "callsigns"))).rawPayload).buffer,
    world.count,
  );
  expect([table.from.length, table.to.length]).toEqual([world.count, world.count]);
  expect(callsigns).toHaveLength(8 * world.count);
  expect(Math.min(...table.from, ...table.to), "everybody has a route").toBeGreaterThanOrEqual(0);
  expect(table.airlines.length).toBeGreaterThan(3);
});

const PLANE: ReportedAircraft = {
  icao24: "000001",
  callsign: "UAE412",
  latitude: 5,
  longitude: 95,
  altitudeFeet: 35_000,
  headingDegrees: 130,
  groundSpeedKnots: 480,
  climbFeetPerMinute: 0,
  positionAgeSeconds: 0,
  onGround: false,
};
/** Dubai and Singapore are in the simulated directory. */
const toSingapore = (): Partial<Directory> => ({
  routes: async (callsigns) =>
    new Map(callsigns.filter((one) => one === "UAE412").map((one) => [one, ["OMDB", "WSSS"]])),
});
const MIXED: ReportedAircraft[] = [
  PLANE,
  { ...PLANE, icao24: "000002", callsign: "N711C" },
  { ...PLANE, icao24: "000003", callsign: "" },
  { ...PLANE, icao24: "000004", headingDegrees: 310 },
  { ...PLANE, icao24: "000005", onGround: true },
];

async function shownBy(server: Awaited<ReturnType<typeof createTestApi>>) {
  const { version } = liveSchema.parse((await server.inject("/v1/live")).json());
  const file = await server.inject(`/v1/snapshots/${version}/world`);
  const world = readSnapshot(Uint8Array.from(file.rawPayload).buffer);
  return Array.from({ length: world.count }, (_, i) => aircraftAt(world, i).icao24);
}

test("only flights in the air with a known route are shown", async () => {
  const { server } = await start(toSingapore, MIXED);
  expect(await shownBy(server)).toEqual(["000001"]);
});

test("without any routes, everybody in the air is shown", async () => {
  const flying = ["000001", "000002", "000003", "000004"];
  const early = await start(() => ({ ...toSingapore(), ready: async () => false }), MIXED);
  expect(await shownBy(early.server)).toEqual(flying);
  const down = () => Promise.reject(new Error("The database is down"));
  const broken = await start(() => ({ ready: down }), MIXED);
  expect(await shownBy(broken.server)).toEqual(flying);
});

test("a picture from before a restart is held to the same rule", async () => {
  const flying = MIXED.filter((one) => !one.onGround);
  const saved = {
    observedAt: 1_000,
    world: encodeSnapshot(1_000, flying),
    callsigns: flying.map(({ callsign }) => callsign),
  };
  const server = await createTestApi({
    directory: { ...createSimulatedDirectory(), ...toSingapore() },
    store: {
      savePoll: async () => {},
      saveSnapshot: async () => {},
      lastPoll: async () => null,
      lastSnapshot: async () => saved,
    },
  });
  expect(await shownBy(server)).toEqual(["000001"]);
});

test("a thousand people asking at once cause one search, and later ones none", async () => {
  const { server, url, asked } = await start();
  await Promise.all(Array.from({ length: 1_000 }, () => server.inject(url)));
  await server.inject(url);
  expect(asked.routes).toBe(1);
});

test("before there are routes it says so, and nobody may keep that answer", async () => {
  let ready = false;
  const { server, url } = await start(() => ({ ready: async () => ready }));
  const early = await server.inject(url);
  expect([early.statusCode, early.headers["cache-control"]]).toEqual([503, "no-store"]);
  ready = true;
  expect((await server.inject(url)).statusCode).toBe(200);
});

test("a failed search isn't remembered", async () => {
  let broken = true;
  const { server, url } = await start((directory) => ({
    async routes(callsigns) {
      if (broken) throw new Error("The database is down");
      return directory.routes(callsigns);
    },
  }));
  expect((await server.inject(url)).statusCode).toBe(500);
  broken = false;
  expect((await server.inject(url)).statusCode).toBe(200);
});

test("one aircraft: what it is, and where it has been", async () => {
  const { server } = await start();
  const response = await server.inject("/v1/aircraft/100001");
  const details = aircraftDetailsSchema.parse(response.json());
  expect(details).toMatchObject({ registration: "SIM-1", type: expect.any(String) });
  expect(details.path).toHaveLength(1);
});

test("one aircraft: every airport its flight calls at, unless it can't be on that route", async () => {
  const airport = (icao: string, latitude: number, longitude: number): Airport => ({
    icao,
    iata: null,
    name: icao,
    city: icao,
    latitude,
    longitude,
  });
  const airports = [
    airport("OMDB", 25.25, 55.36),
    airport("YSSY", -33.95, 151.18),
    airport("NZCH", -43.49, 172.53),
  ];
  const overTheOcean = { latitude: 5, longitude: 95, groundSpeedKnots: 480, altitudeFeet: 35_000 };
  const plane = { ...overTheOcean, climbFeetPerMinute: 0, positionAgeSeconds: 0, onGround: false };
  const { server } = await start(
    () => ({
      airports: async (codes) => airports.filter(({ icao }) => codes.includes(icao)),
      routes: async (callsigns) =>
        new Map(callsigns.map((callsign) => [callsign, ["OMDB", "YSSY", "NZCH"]] as const)),
    }),
    [
      { ...plane, icao24: "000001", callsign: "UAE412", headingDegrees: 130 },
      { ...plane, icao24: "000002", callsign: "UAE413", headingDegrees: 310 },
      { ...plane, icao24: "000003", callsign: "", headingDegrees: 130 },
      { ...plane, icao24: "000004", callsign: "UAE412", headingDegrees: 130, onGround: true },
    ],
  );
  const stops = async (icao24: string) =>
    aircraftDetailsSchema
      .parse((await server.inject(`/v1/aircraft/${icao24}`)).json())
      .stops.map(({ icao }) => icao);
  expect(await stops("000001")).toEqual(["OMDB", "YSSY", "NZCH"]);
  expect(await stops("000002"), "flies the other way").toEqual([]);
  expect(await stops("000003"), "sends no callsign").toEqual([]);
  expect(await stops("000004"), "has landed").toEqual([]);
});

test("an unknown aircraft is a cached answer too, and nonsense never reaches the database", async () => {
  const asked: string[] = [];
  const { server } = await start(() => ({
    async aircraft(icao24) {
      asked.push(icao24);
      return null;
    },
  }));
  const response = await server.inject("/v1/aircraft/ffffff");
  expect([response.statusCode, response.headers["cache-control"]]).toEqual([
    404,
    expect.stringContaining("max-age=60"),
  ]);
  expect((await server.inject("/v1/aircraft/drop-table")).statusCode).toBe(404);
  expect(asked).toEqual(["ffffff"]);
});
