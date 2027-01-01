import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRefresh } from "../src/business/modules/flights/index.ts";
import type { DirectoryFile } from "../src/data/directory.ts";
import type { TableName } from "../src/data/directory-store.ts";
import { createTestApi } from "./support/api.ts";

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
beforeEach(() => void vi.useFakeTimers({ now: 100 * DAY, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

function setup(importedAt: Partial<Record<TableName, number>>) {
  const replaced: string[] = [];
  const warnings: string[] = [];
  const broken = new Set<string>();
  const file = (name: TableName, days: number): DirectoryFile<TableName> => ({
    name,
    days,
    async *rows() {},
  });
  const refresh = createRefresh({
    files: [file("airline", 7), file("route", 1)],
    store: {
      importedAt: async (name) => importedAt[name] ?? null,
      async replace({ name }) {
        if (broken.has(name)) throw new Error("broken");
        importedAt[name] = Date.now();
        replaced.push(name);
        return 1;
      },
    },
    warn: (_problem, message) => warnings.push(message),
  });
  return { refresh, replaced, warnings, broken };
}

test("downloads what is missing or too old, and nothing else", async () => {
  const { refresh, replaced } = setup({ airline: 95 * DAY, route: 98 * DAY });
  await refresh.run();
  expect(replaced).toEqual(["route"]);
  for (let day = 1; day <= 3; day++) {
    // Each run begins at another moment of its hour.
    vi.setSystemTime((100 + day) * DAY - (day % 2) * HOUR * 0.9);
    await refresh.run();
  }
  expect(replaced, "3 more days' routes, and a week's airlines").toEqual([
    "route",
    "route",
    "airline",
    "route",
    "route",
  ]);
});

test("one broken file doesn't hold up the others, and the next run tries it again", async () => {
  const { refresh, replaced, warnings, broken } = setup({});
  broken.add("airline");
  await refresh.run();
  expect([replaced, warnings]).toEqual([["route"], ["The airline file could not be imported"]]);
  broken.clear();
  await refresh.run();
  expect(replaced).toEqual(["route", "airline"]);
});

test("only the daily schedule can start it", async () => {
  let runs = 0;
  const refresh = { run: async () => void runs++ };
  const ask = async (refreshSecret: string, authorization?: string) => {
    const server = createTestApi({ refresh, refreshSecret });
    return (await server.inject({ url: "/v1/refresh", headers: authorization ? { authorization } : {} }))
      .statusCode;
  };
  expect(await ask("secret")).toBe(401);
  expect(await ask("secret", "Bearer wrong")).toBe(401);
  expect(await ask("", "Bearer "), "no secret is set").toBe(401);
  expect(runs).toBe(0);
  expect(await ask("secret", "Bearer secret")).toBe(200);
  expect(runs).toBe(1);
});
