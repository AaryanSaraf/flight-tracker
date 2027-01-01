import { expect, test } from "vitest";
import { createStandingData } from "../src/data/providers/standing-data.ts";
import { fakeFetch, recorded } from "./support/fake-fetch.ts";

async function read(name: string, answer: Response | Error) {
  const { fetch, calls } = fakeFetch(answer);
  const file = createStandingData({ fetch }).find((one) => one.name === name);
  const rows = [];
  for await (const batch of file?.rows(AbortSignal.timeout(5_000)) ?? []) rows.push(...batch);
  return { rows, calls };
}

test("airlines: the three-letter code, the two-letter code and the name", async () => {
  const { rows } = await read("airline", recorded("airlines.csv"));
  expect(rows).toContainEqual(["UAE", "EK", "Emirates"]);
  expect(rows, "a comma in the name").toContainEqual([
    "ACR",
    null,
    "Aerocenter, Escuela de Formación de Pilotos Privados de Avión",
  ]);
  expect(
    rows.map(([icao]) => icao),
    "no callsign starts with a code of two letters",
  ).not.toContain("1B");
});

test("airports: with and without a ticket code", async () => {
  const { rows } = await read("airport", recorded("airports.csv.gz"));
  expect(rows).toContainEqual([
    "OMDB",
    "DXB",
    "Dubai International Airport",
    "Dubai",
    "25.252800",
    "55.364399",
  ]);
  expect(rows.find(([icao]) => icao === "IN00")?.[1]).toBeNull();
});

test("routes: every stop", async () => {
  const { rows } = await read("route", recorded("routes.csv.gz"));
  expect(rows).toContainEqual(["UAE412", "OMDB-YSSY-NZCH"]);
  expect(rows).toContainEqual(["DAG0KS", "KEUL-KSDL"]);
});

test("aircraft: registration and type, and never an owner's name", async () => {
  const { rows } = await read("aircraft", recorded("aircraft.csv.gz"));
  expect(rows).toContainEqual(["89610e", "A6-ECG", "BOEING 777-300ER"]);
  expect(rows, "a code for testing, not an aircraft").not.toContainEqual(expect.arrayContaining(["000011"]));
  expect(JSON.stringify(rows)).not.toContain("SOMEBODY");
});

test("a refused download is an error, not an empty table", async () => {
  await expect(read("route", new Response("no", { status: 503 }))).rejects.toThrow("503");
});
