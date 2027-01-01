import { afterAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/data/database.ts";

const database = createDatabase(loadConfig(process.env).DATABASE_URL);
const unreachable = createDatabase("postgres://flight:flight@127.0.0.1:1/flight_tracker");
afterAll(() => Promise.all([database.close(), unreachable.close()]));

test("ping reaches the real database", async () => {
  expect(await database.ping()).toBe(true);
});

test("ping reports an unreachable database instead of throwing", async () => {
  expect(await unreachable.ping()).toBe(false);
});
