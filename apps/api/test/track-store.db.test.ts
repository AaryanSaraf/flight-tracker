import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/data/database.ts";
import { createTrackStore, type Sighting } from "../src/data/track-store.ts";

const schema = `test_${randomUUID().replaceAll("-", "")}`;
const url = new URL(loadConfig(process.env).DATABASE_URL);
const admin = createDatabase(url.href);
url.searchParams.set("options", `-c search_path=${schema}`);
const database = createDatabase(url.href);
const tracks = createTrackStore(database);

beforeAll(async () => {
  await admin.query(`create schema ${schema}`);
  await database.migrate();
});
beforeEach(async () => void (await database.query("truncate track")));
afterAll(async () => {
  await database.close();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.close();
});

const plane: Sighting = { icao24: "8960f8", latitude: 0, longitude: 0, headingDegrees: 90, onGround: false };
const add = (seconds: number, ...changes: Partial<Sighting>[]) =>
  tracks.add(
    "simulated",
    1_000_000 + seconds,
    changes.map((change) => ({ ...plane, ...change })),
  );
const longitudes = async (icao24 = "8960f8") =>
  (await tracks.find("simulated", icao24))?.map(([, longitude]) => longitude) ?? null;

test("keeps every turn, but few points of a straight line", async () => {
  for (let i = 0; i <= 8; i++) await add(100 * i, { longitude: i });
  await add(900, { longitude: 9, headingDegrees: 120 });
  expect(await longitudes()).toEqual([0, 3, 6, 9]);
});

test("a small change of course across north is not a turn", async () => {
  await add(0, { longitude: 1, headingDegrees: 358 });
  await add(60, { longitude: 2, headingDegrees: 1 });
  expect(await longitudes()).toEqual([1]);
  await add(120, { longitude: 3, headingDegrees: 10 });
  expect(await longitudes()).toEqual([1, 3]);
});

test("starts again after landing, and after a long time out of sight", async () => {
  await add(0, { longitude: 1 });
  await add(400, { longitude: 2 });
  await add(800, { longitude: 3, onGround: true });
  await add(1_200, { longitude: 4 });
  expect(await longitudes()).toEqual([3, 4]);
  await add(3_000, { longitude: 9.12345 });
  expect(await tracks.find("simulated", "8960f8")).toEqual([[0, 9.123]]);
});

test("forgets aircraft that are gone, and keeps sources apart", async () => {
  await add(0, { icao24: "aaaaaa" });
  await add(1_100, {});
  expect(await longitudes("aaaaaa"), "may come back").toEqual([0]);
  await add(1_300, {});
  expect(await longitudes("aaaaaa")).toBeNull();
  expect(await tracks.find("opensky", "8960f8")).toBeNull();
});
