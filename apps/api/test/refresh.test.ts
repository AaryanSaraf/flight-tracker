import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRefresh } from "../src/business/modules/flights/index.ts";
import type { DirectoryFile } from "../src/data/directory.ts";
import type { TableName } from "../src/data/directory-store.ts";

const DAY = 24 * 60 * 60 * 1_000;
beforeEach(() => void vi.useFakeTimers({ now: 100 * DAY }));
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
  refresh.start();
  await vi.advanceTimersByTimeAsync(DAY / 2);
  expect(replaced).toEqual(["route"]);
  await vi.advanceTimersByTimeAsync(2 * DAY);
  await refresh.stop();
  expect(replaced, "3 days' routes, and a week's airlines").toEqual(["route", "route", "airline", "route"]);
});

test("one broken file doesn't hold up the others, and is tried again an hour later", async () => {
  const { refresh, replaced, warnings, broken } = setup({});
  broken.add("airline");
  refresh.start();
  await vi.advanceTimersByTimeAsync(1_000);
  expect([replaced, warnings]).toEqual([["route"], ["The airline file could not be imported"]]);
  broken.clear();
  await vi.advanceTimersByTimeAsync(60 * 60 * 1_000);
  await refresh.stop();
  expect(replaced).toEqual(["route", "airline"]);
});
