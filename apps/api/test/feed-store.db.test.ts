import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/data/database.ts";
import { createFeedStore } from "../src/data/feed-store.ts";
import { createTestApi } from "./support/api.ts";

// Every checkout shares one database, so each run gets a schema of its own.
const schema = `test_${randomUUID().replaceAll("-", "")}`;
const url = new URL(loadConfig(process.env).DATABASE_URL);
const admin = createDatabase(url.href);
url.searchParams.set("options", `-c search_path=${schema}`);
const database = createDatabase(url.href);
const store = createFeedStore(database);

beforeAll(async () => void (await admin.query(`create schema ${schema}`)));
afterAll(async () => {
  await database.close();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.close();
});

test("several processes can prepare the tables at the same moment", async () => {
  const processes = [1, 2, 3].map(() => createDatabase(url.href));
  await Promise.all(processes.map((one) => one.migrate()));
  await Promise.all(processes.map((one) => one.close()));
  expect(await database.query("select name from migration")).toEqual([{ name: "001-feed.sql" }]);
});

test("remembers the latest poll of each source", async () => {
  const poll = { durationMs: 940, aircraft: 5_260, error: null };
  await store.savePoll("opensky", { ...poll, startedAt: 2_000, creditsLeft: 3_992 });
  await store.savePoll("opensky", { ...poll, startedAt: 1_000, creditsLeft: 3_996 });
  await store.savePoll("adsblol", {
    startedAt: 3_000,
    durationMs: 9,
    creditsLeft: 1,
    aircraft: null,
    error: "down",
  });
  expect(await store.lastPoll("opensky")).toEqual({ startedAt: 2_000, creditsLeft: 3_992 });
  expect(await store.lastPoll("unknown")).toBeNull();
});

test("keeps only the newest snapshot of each source", async () => {
  const save = (observedAt: number, byte: number) =>
    store.saveSnapshot("opensky", { observedAt, world: Uint8Array.of(byte), callsigns: [`CALL${byte}`, ""] });
  await save(200, 2);
  await save(100, 1); // arrives late
  const saved = await store.lastSnapshot("opensky");
  expect([[...(saved?.world ?? [])], saved?.callsigns]).toEqual([[2], ["CALL2", ""]]);
  expect(await database.query("select count(*)::int as rows from snapshot")).toEqual([{ rows: 1 }]);
});

test("a restarted API shows the last picture at once, without polling again", async () => {
  const before = await createTestApi({ store });
  await before.inject("/v1/live");
  await expect.poll(async () => (await before.inject("/v1/live")).statusCode).toBe(200);
  const shown = (await before.inject("/v1/live")).json();
  await expect.poll(() => store.lastSnapshot("simulated")).not.toBeNull();
  await before.close();

  const after = await createTestApi({ store });
  const restarted = await after.inject("/v1/live");
  await after.close();
  expect(restarted.statusCode).toBe(200);
  expect(restarted.json()).toMatchObject({ version: shown.version, source: "simulated" });
  // A full day's allowance over what is left of today can't pay for another poll within seconds.
  expect(restarted.json().nextUpdateAt).toBeGreaterThanOrEqual(shown.observedAt + 5);
});
