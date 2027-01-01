import {
  aircraftDetailsSchema,
  type FlightTable,
  flightTableSchema,
  liveSchema,
  readCallsigns,
  readSnapshot,
} from "@flight-tracker/contracts";
import { expect, test } from "vitest";
import type { Directory } from "../src/data/directory.ts";
import { createSimulatedDirectory } from "../src/data/providers/simulated.ts";
import { createTestApi } from "./support/api.ts";

const COUNT = 50;

/** An API with its first picture, whose directory also counts how often it is asked for routes. */
async function start(changes: (directory: Directory) => Partial<Directory> = () => ({})) {
  const asked = { routes: 0 };
  const simulated = createSimulatedDirectory({ count: COUNT });
  const changed = { ...simulated, ...changes(simulated) };
  const server = await createTestApi({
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
  for (let i = 0; i < world.count; i++) {
    const named = callsigns[8 * i] !== 32;
    expect((table.from[i] ?? -1) >= 0, `aircraft ${i} has a route if it has a callsign`).toBe(named);
  }
  expect(table.airlines.length).toBeGreaterThan(3);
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
