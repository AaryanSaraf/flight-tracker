import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase, prepared } from "../src/data/database.ts";
import { createFeedStore, type PollState } from "../src/data/feed-store.ts";
import { createTestApi } from "./support/api.ts";

// Every checkout shares one database, so each run gets a schema of its own.
const schema = `test_${randomUUID().replaceAll("-", "")}`;
const url = new URL(loadConfig(process.env).DATABASE_URL);
const admin = createDatabase(url.href);
url.searchParams.set("options", `-c search_path=${schema}`);
const database = createDatabase(url.href);
const store = createFeedStore(prepared(database));

beforeAll(async () => {
  await admin.query(`create schema ${schema}`);
});
afterAll(async () => {
  await database.close();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.close();
});

test("several processes can prepare the tables at the same moment", async () => {
  const processes = [1, 2, 3].map(() => createDatabase(url.href));
  await Promise.all(processes.map((one) => one.migrate()));
  await Promise.all(processes.map((one) => one.close()));
  const applied = await database.query("select name from migration order by name");
  expect(applied).toEqual([
    { name: "001-feed.sql" },
    { name: "002-poll-memory.sql" },
    { name: "003-directory.sql" },
    { name: "004-shared-state.sql" },
  ]);
});

const STATE: PollState = {
  revision: 0,
  lastPollAt: 2_000,
  creditsLeft: 3_996,
  refillAt: 9_000,
  failures: 1,
  retryAt: null,
  refusedUntil: 7_000,
  busyUntil: 3_000,
  spareSavedAt: null,
};

test("remembers what polling taught us, for each source", async () => {
  expect(await store.newest("opensky")).toEqual({ version: null, poll: null });
  const saved = await store.change("opensky", STATE);
  expect(saved).toEqual({ ...STATE, revision: 1 });
  expect((await store.newest("opensky")).poll).toEqual(saved);
  expect((await store.newest("adsblol")).poll).toBeNull();
});

test("of 50 copies that want to poll at the same moment, one may", async () => {
  // Each with connections of its own, like the real ones.
  const copies = Array.from({ length: 10 }, () => createDatabase(url.href));
  const stores = copies.map((one) => createFeedStore(one));
  const race = (state: PollState) =>
    Promise.all(Array.from({ length: 50 }, (_, i) => stores[i % 10]?.change("simulated", state)));
  const first = (await race(STATE)).filter(Boolean);
  expect(first, "before there is a row").toHaveLength(1);
  expect((await race(first[0] as PollState)).filter(Boolean), "and after").toHaveLength(1);
  expect((await store.newest("simulated")).poll?.revision).toBe(2);
  await Promise.all(copies.map((one) => one.close()));
});

test("keeps every poll, to see later what it cost", async () => {
  const poll = { startedAt: 2_000, durationMs: 940, creditsLeft: 3_992 };
  await store.savePoll("opensky", { ...poll, aircraft: 5_260, error: null });
  await store.savePoll("opensky", { ...poll, aircraft: null, error: "refused" });
  const rows = await database.query("select credits_left, aircraft, error from poll order by id");
  expect(rows).toEqual([
    { credits_left: 3_992, aircraft: 5_260, error: null },
    { credits_left: 3_992, aircraft: null, error: "refused" },
  ]);
});

test("gives back a version exactly, and knows the newest", async () => {
  const files = { world: Buffer.of(1), callsigns: Buffer.of(2), flights: null };
  await store.saveVersion("opensky", { observedAt: 1_000, flying: 7, ...files });
  await store.saveVersion("opensky", { observedAt: 900, flying: 6, ...files, flights: Buffer.of(3) });
  expect((await store.newest("opensky")).version).toEqual({ observedAt: 1_000, flying: 7 });
  expect(await store.version("opensky", 1_000)).toEqual({ observedAt: 1_000, flying: 7, ...files });
  expect((await store.version("opensky", 900))?.flights).toEqual(Buffer.of(3));
  expect(await store.version("opensky", 901)).toBeNull();
  expect(await store.version("adsblol", 1_000)).toBeNull();
});

test("keeps versions that somebody may still ask for, and deletes the rest", async () => {
  const save = (observedAt: number) =>
    store.saveVersion("adsblol", {
      observedAt,
      flying: 1,
      world: Buffer.of(1),
      callsigns: Buffer.of(1),
      flights: null,
    });
  const kept = async () =>
    (await database.query("select observed_at from version where source = 'adsblol' order by 1")).map(
      (row) => (row.observed_at as Date).getTime() / 1_000,
    );
  // At the fastest pace, 5 minutes are 60 versions.
  for (let time = 10_000; time <= 10_400; time += 5) await save(time);
  expect([(await kept()).length, (await kept())[0]]).toEqual([61, 10_100]);
  // After a quiet night, visitors are still looking at the last one from yesterday.
  await save(50_000);
  expect(await kept()).toEqual([10_385, 10_390, 10_395, 10_400, 50_000]);
});

test("losing the connection while preparing the tables is an error, not a crash", async () => {
  // Stands between the victim and the database, so the connection can vanish without a goodbye.
  const sockets: Socket[] = [];
  const cable = createServer((near) => {
    const far = connect(Number(url.port), url.hostname);
    sockets.push(near, far);
    near.on("error", () => {}).pipe(far);
    far.on("error", () => {}).pipe(near);
  }).listen(0, "127.0.0.1");
  await once(cable, "listening");
  const throughCable = new URL(url);
  throughCable.hostname = "127.0.0.1";
  throughCable.port = String((cable.address() as AddressInfo).port);
  throughCable.searchParams.set("application_name", schema);

  // A locked table keeps the victim waiting inside migrate() until we cut it off.
  const blocker = createDatabase(url.href);
  await blocker.query("begin; lock table migration in access exclusive mode");
  const victim = createDatabase(throughCable.href);
  const outcome = victim.migrate().then(
    () => "prepared",
    () => "failed",
  );
  const waiting = `select 1 from pg_stat_activity where application_name = '${schema}' and wait_event_type = 'Lock'`;
  await expect.poll(async () => (await admin.query(waiting)).length).toBe(1);
  for (const socket of sockets) socket.destroy();
  expect(await outcome).toBe("failed");

  cable.close();
  await Promise.all([blocker.close(), victim.close()]);
});

test("a new copy of the API shows the last picture at once, without polling again", async () => {
  await database.query("truncate poll_state, version");
  const before = createTestApi({ store });
  await before.inject("/v1/live");
  await expect.poll(async () => (await before.inject("/v1/live")).statusCode).toBe(200);
  const shown = (await before.inject("/v1/live")).json();
  await before.close();

  const after = createTestApi({ store });
  const restarted = (await after.inject("/v1/live")).json();
  await after.close();
  expect(restarted).toMatchObject({ version: shown.version, source: "simulated" });
  // A full day's allowance over what is left of today can't pay for another poll within seconds.
  expect(restarted.nextUpdateAt).toBeGreaterThanOrEqual(shown.observedAt + 5);
});
