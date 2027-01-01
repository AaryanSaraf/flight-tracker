import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createDatabase, prepared } from "../src/data/database.ts";
import { createDirectoryStore, type TableName } from "../src/data/directory-store.ts";
import { createStandingData } from "../src/data/providers/standing-data.ts";
import { fakeFetch, recorded } from "./support/fake-fetch.ts";

const schema = `test_${randomUUID().replaceAll("-", "")}`;
const url = new URL(loadConfig(process.env).DATABASE_URL);
const admin = createDatabase(url.href);
url.searchParams.set("options", `-c search_path=${schema}`);
const database = createDatabase(url.href);
const store = createDirectoryStore(prepared(database));
const signal = AbortSignal.timeout(30_000);

beforeAll(async () => void (await admin.query(`create schema ${schema}`)));
afterAll(async () => {
  await database.close();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.close();
});

const importFile = (name: TableName, file: string) => {
  const { fetch } = fakeFetch(recorded(file));
  const found = createStandingData({ fetch }).find((one) => one.name === name);
  if (!found) throw new Error(`No file for ${name}`);
  return store.replace(found, signal);
};
const routes = (...rows: [string, string][]) => ({
  name: "route" as const,
  days: 1,
  async *rows() {
    yield rows;
  },
});

test("the recorded files answer who an aircraft is and where it is going", async () => {
  expect(await store.ready(), "before the first import").toBe(false);
  await importFile("airline", "airlines.csv");
  await importFile("airport", "airports.csv.gz");
  await importFile("aircraft", "aircraft.csv.gz");
  expect(await store.ready(), "routes come last").toBe(false);
  await importFile("route", "routes.csv.gz");
  expect(await store.ready()).toBe(true);
  expect(await store.importedAt("route")).toBeGreaterThan(Date.now() - 60_000);

  const stops = (await store.routes(["UAE412", "XXX1"])).get("UAE412") ?? [];
  expect(stops).toEqual(["OMDB", "YSSY", "NZCH"]);
  expect((await store.airports(stops)).map(({ city }) => city).sort()).toEqual([
    "Christchurch",
    "Dubai",
    "Sydney",
  ]);
  expect(await store.airlines(["UAE", "XXX"])).toEqual([{ icao: "UAE", iata: "EK", name: "Emirates" }]);
  expect(await store.aircraft("89610e")).toEqual({ registration: "A6-ECG", type: "BOEING 777-300ER" });
  expect(await store.aircraft("ffffff")).toBeNull();
});

test("a new file replaces the old one completely, again and again", async () => {
  await store.replace(routes(["AAA1", "A-B"], ["AAA2", "A-B"], ["AAA1", "C-D"]), signal);
  await store.replace(routes(["AAA2", "B-A"], ["AAA3", "A-B"]), signal);
  const found = await store.routes(["AAA1", "AAA2", "AAA3"]);
  expect([...found.keys()].sort()).toEqual(["AAA2", "AAA3"]);
  expect(found.get("AAA2")).toEqual(["B", "A"]);
});

test("a download that breaks off or is far too short changes nothing", async () => {
  await store.replace(routes(["BBB1", "A-B"], ["BBB2", "A-B"], ["BBB3", "A-B"]), signal);
  const broken = {
    ...routes(),
    async *rows() {
      yield [["CCC1", "A-B"]];
      throw new Error("The connection was lost");
    },
  };
  await expect(store.replace(broken, signal)).rejects.toThrow("connection was lost");
  await expect(store.replace(routes(["CCC1", "A-B"]), signal)).rejects.toThrow("has 1 rows");
  expect([...(await store.routes(["BBB1", "CCC1"])).keys()]).toEqual(["BBB1"]);
});
