import { encodeCallsigns } from "@flight-tracker/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createBookLoader } from "../lib/book-loader.ts";
import type { FeedState } from "../lib/live-feed.ts";
import { snapshotOf } from "./aircraft.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup() {
  const asked: string[] = [];
  const api = { down: false };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    asked.push(String(input).replace("/api/v1/snapshots/", ""));
    if (api.down) return new Response(null, { status: 503 });
    if (String(input).endsWith("callsigns")) return new Response(encodeCallsigns(["UAE412"]));
    return Response.json({
      airlines: [{ icao: "UAE", iata: "EK", name: "Emirates" }],
      airports: [],
      from: [-1],
      to: [-1],
    });
  });
  const listeners = new Set<() => void>();
  let state: FeedState = { latest: null, failing: false };
  const loader = createBookLoader(
    {
      state: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    { fetch: fetch as typeof globalThis.fetch },
  );
  const publish = async (version: number) => {
    const live = {
      version,
      observedAt: version,
      nextUpdateAt: version + 96,
      answeredAt: version,
      source: "simulated",
    } as const;
    state = { latest: { live, snapshot: snapshotOf(version, {}) }, failing: false };
    for (const listener of listeners) listener();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { loader, asked, api, publish };
}

test("comes after the first aircraft, and then only for those who use it", async () => {
  const { loader, asked, publish } = setup();
  const stop = loader.start();
  expect(asked).toEqual([]);
  await publish(100);
  expect(asked).toEqual(["100/callsigns", "100/flights"]);
  expect(loader.state().book).toMatchObject({ version: 100, callsigns: "UAE412  " });
  await publish(196);
  expect(asked, "nobody is searching").toHaveLength(2);

  loader.keepFresh(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.state().book?.version).toBe(196);
  await publish(292);
  expect(loader.state().book?.version).toBe(292);
  loader.keepFresh(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(asked, "once per version").toHaveLength(6);
  stop();
});

test("a page that stays open learns about new flights every ten minutes", async () => {
  const { loader, asked, publish } = setup();
  const stop = loader.start();
  for (const version of [100, 196, 699]) await publish(version);
  expect(asked).toEqual(["100/callsigns", "100/flights"]);
  await publish(700);
  expect(loader.state().book?.version).toBe(700);
  await publish(796);
  expect(asked).toHaveLength(4);
  stop();
});

test("tries again when the API can't answer yet, and says so in the meantime", async () => {
  const { loader, api, publish } = setup();
  const stop = loader.start();
  api.down = true;
  await publish(100);
  expect(loader.state()).toEqual({ book: null, failing: true });
  api.down = false;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(loader.state()).toMatchObject({ book: { version: 100 }, failing: false });
  stop();
});
