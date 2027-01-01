import { randomUUID } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import { aircraftDetailsSchema, flightTableSchema, liveSchema } from "@flight-tracker/contracts";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/data/database.ts";
import { createDirectoryStore, type TableName } from "../src/data/directory-store.ts";
import { createFeedStore } from "../src/data/feed-store.ts";
import type { PositionProvider } from "../src/data/position-provider.ts";
import { createTestApi } from "./support/api.ts";

const schema = `test_${randomUUID().replaceAll("-", "")}`;
const real = new URL(loadConfig(process.env).DATABASE_URL);
const admin = createDatabase(real.href);

/** Between the API and the real database, so that it can be cut or go silent without stopping the database. */
function createRelay() {
  const sockets = new Set<Socket>();
  const relay = { state: "up" as "up" | "cut" | "silent" };
  const server = createServer((near) => {
    if (relay.state === "cut") return near.destroy();
    const far = connect(Number(real.port), real.hostname);
    for (const [one, other] of [
      [near, far],
      [far, near],
    ] as const) {
      sockets.add(one);
      one.on("data", (data) => relay.state === "up" && other.write(data));
      one.on("error", () => {});
      one.on("close", () => {
        sockets.delete(one);
        other.destroy();
      });
    }
  });
  return {
    server,
    change(state: typeof relay.state) {
      relay.state = state;
      // A silent connection looks open, and only time tells. All others notice at once.
      if (state !== "silent") for (const socket of sockets) socket.destroy();
    },
  };
}

const relay = createRelay();
beforeAll(async () => {
  await admin.query(`create schema ${schema}`);
  await new Promise<void>((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
});
afterAll(async () => {
  relay.change("cut");
  relay.server.close();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.close();
});

test("visitors keep the globe, search and routes while the database is gone or silent", async () => {
  const address = relay.server.address();
  if (!address || typeof address === "string") throw new Error("The relay isn't listening");
  const url = new URL(real);
  url.host = `127.0.0.1:${address.port}`;
  url.searchParams.set("options", `-c search_path=${schema}`);
  const database = createDatabase(url.href);
  const directory = createDirectoryStore(database);
  const files: [TableName, (string | null)[][]][] = [
    ["airline", [["UAE", "EK", "Emirates"]]],
    [
      "airport",
      [
        ["OMDB", "DXB", "Dubai International Airport", "Dubai", "25.25", "55.36"],
        ["YSSY", "SYD", "Sydney Airport", "Sydney", "-33.95", "151.18"],
      ],
    ],
    ["route", [["UAE412", "OMDB-YSSY"]]],
    ["aircraft", [["000001", "A6-ECG", "BOEING 777-300ER"]]],
  ];
  for (const [name, rows] of files) {
    await directory.replace(
      {
        name,
        days: 1,
        rows: async function* () {
          yield rows;
        },
      },
      AbortSignal.timeout(5_000),
    );
  }

  let observedAt = Math.floor(Date.now() / 1_000) - 1_000;
  const provider: PositionProvider = {
    name: "simulated",
    allowance: { creditsPerDay: 1e6, creditsPerPoll: 1, reservedCredits: 0, minSeconds: 0.05 },
    fetchPositions: async () => ({
      observedAt: observedAt++,
      aircraft: [
        {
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
        },
      ],
      creditsLeft: null,
    }),
  };
  const server = await createTestApi({
    provider,
    directory,
    store: createFeedStore(database),
    ping: database.ping,
  });
  const live = async () => liveSchema.parse((await server.inject("/v1/live")).json()).version;
  const look = async () => {
    const version = await live();
    await expect.poll(live, { message: "the globe goes on" }).toBeGreaterThan(version);
    // Of a version nobody has asked about yet.
    const flights = await server.inject(`/v1/snapshots/${await live()}/flights`);
    const one = await server.inject("/v1/aircraft/000001");
    const details = aircraftDetailsSchema.parse(one.json());
    return {
      database: (await server.inject("/v1/status")).json().database,
      from: flightTableSchema.parse(flights.json()).airports.map(({ city }) => city),
      type: details.type,
      stops: details.stops.length,
      seen: details.path.length > 0,
      keptFor: one.headers["cache-control"],
    };
  };

  await expect.poll(async () => (await server.inject("/v1/live")).statusCode).toBe(200);
  const normal = await look();
  expect(normal).toEqual({
    database: "up",
    from: ["Dubai", "Sydney"],
    type: "BOEING 777-300ER",
    stops: 2,
    seen: true,
    keptFor: "public, max-age=60, stale-while-revalidate=600",
  });
  const without = { ...normal, database: "down", type: null, keptFor: "public, max-age=10" };
  relay.change("cut");
  expect(await look(), "gone").toEqual(without);
  relay.change("up");
  expect(await look(), "back").toEqual(normal);
  relay.change("silent");
  expect(await look(), "silent").toEqual(without);

  // Somebody we have never seen: no answer, and nothing about our machines.
  const unknown = await server.inject("/v1/aircraft/ffffff");
  expect([unknown.statusCode, unknown.headers["cache-control"]]).toEqual([500, "no-store"]);
  expect(unknown.json()).toEqual({ message: "Something went wrong. Try again in a moment" });

  relay.change("up");
  expect(await look(), "back again").toEqual(normal);
  await server.close();
  await database.close();
}, 30_000);
