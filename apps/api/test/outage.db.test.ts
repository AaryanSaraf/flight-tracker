import { randomUUID } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import {
  aircraftDetailsSchema,
  flightTableSchema,
  liveSchema,
  type Spare,
  spareSchema,
} from "@flight-tracker/contracts";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase, prepared } from "../src/data/database.ts";
import { createDirectoryStore, type TableName } from "../src/data/directory-store.ts";
import { createFeedStore } from "../src/data/feed-store.ts";
import type { PositionProvider } from "../src/data/position-provider.ts";
import { createTrackStore } from "../src/data/track-store.ts";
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

test("without the database nothing is made up, the spare copy is there, and everything comes back", async () => {
  const address = relay.server.address();
  if (!address || typeof address === "string") throw new Error("The relay isn't listening");
  const url = new URL(real);
  url.host = `127.0.0.1:${address.port}`;
  url.searchParams.set("options", `-c search_path=${schema}`);
  const database = createDatabase(url.href);
  const tables = prepared(database);
  const directory = createDirectoryStore(tables);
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

  const observedAt = Math.floor(Date.now() / 1_000) - 1_000;
  let polls = 0;
  /** A poll can't end before this does. */
  let hold: Promise<void> | undefined;
  const provider: PositionProvider = {
    name: "simulated",
    allowance: { creditsPerDay: 1e6, creditsPerPoll: 1, reservedCredits: 0, minSeconds: 0.05 },
    fetchPositions: async () => {
      await hold;
      return {
        observedAt: observedAt + polls++,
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
      };
    },
  };
  const problems: string[] = [];
  let spare: Spare | null = null;
  const server = createTestApi({
    provider,
    directory,
    store: createFeedStore(tables),
    tracks: createTrackStore(tables),
    spares: {
      save: async (one) => {
        spare = one;
      },
      read: async () => spare,
    },
    ping: database.ping,
    warn: (_problem, message) => problems.push(message),
  });
  const polling = async () => {
    const [state] = await admin.query(`select busy_until > now() as polling from ${schema}.poll_state`);
    return state?.polling === true;
  };
  const live = async () => liveSchema.parse((await server.inject("/v1/live")).json()).version;
  const look = async () => {
    const version = await live();
    await expect.poll(live, { message: "the globe goes on" }).toBeGreaterThan(version);
    const flights = await server.inject(`/v1/snapshots/${await live()}/flights`);
    const one = aircraftDetailsSchema.parse((await server.inject("/v1/aircraft/000001")).json());
    return {
      database: (await server.inject("/v1/status")).json().database,
      from: flightTableSchema.parse(flights.json()).airports.map(({ city }) => city),
      type: one.type,
      stops: one.stops.length,
      seen: one.path.length > 0,
    };
  };
  /** Each answer is an error that no cache may keep, so a CDN goes on sending the last good one. */
  const lookWithout = async () => {
    for (const path of ["live", "snapshots/1000/world", "aircraft/000001"]) {
      const response = await server.inject(`/v1/${path}`);
      expect([response.statusCode, response.headers["cache-control"]], path).toEqual([500, "no-store"]);
      // Nothing about our machines.
      expect(response.json()).toEqual({ message: "Something went wrong. Try again in a moment" });
    }
    expect((await server.inject("/v1/status")).json().database).toBe("down");
    expect(spareSchema.parse((await server.inject("/v1/spare")).json()).live.version).toBeGreaterThan(1);
    return polls;
  };

  await expect.poll(async () => (await server.inject("/v1/live")).statusCode).toBe(200);
  const normal = await look();
  expect(normal).toEqual({
    database: "up",
    from: ["Dubai", "Sydney"],
    type: "BOEING 777-300ER",
    stops: 2,
    seen: true,
  });

  // Only a visitor starts a poll, so once this one is over nothing is under way.
  await expect.poll(polling).toBe(false);
  relay.change("cut");
  const before = await lookWithout();
  await lookWithout();
  expect(polls, "nobody can agree on who polls, so nobody does").toBe(before);
  relay.change("up");
  expect(await look(), "back").toEqual(normal);

  // In the middle of a poll, nobody can write down that it is over.
  await expect.poll(polling).toBe(false);
  let release = () => {};
  hold = new Promise((resolve) => {
    release = resolve;
  });
  await expect.poll(async () => (await live()) && (await polling())).toBe(true);
  relay.change("silent");
  release();
  await lookWithout();
  await expect.poll(() => problems, { timeout: 10_000 }).toContain("The update could not be saved");
  relay.change("up");
  expect(await polling(), "the others wait, because it might still be going on").toBe(true);
  await admin.query(`update ${schema}.poll_state set busy_until = now()`); // instead of waiting 35 seconds
  expect(await look(), "back again").toEqual(normal);
  await server.close();
  await database.close();
}, 30_000);
