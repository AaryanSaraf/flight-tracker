import { encodeSnapshot, type Spare } from "@flight-tracker/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createLiveFeed } from "../lib/live-feed.ts";
import { AIRLINER } from "./aircraft.ts";

const START = 1_800_000_000;

/** Browser time. The server's is `skew` seconds ahead. */
const seconds = () => Date.now() / 1_000 - START;

beforeEach(() => {
  vi.useFakeTimers({ now: START * 1_000 });
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const visiblePage = () =>
  Object.assign(new EventTarget(), { hidden: false }) as unknown as Document & { hidden: boolean };

/** An API with a new version every 96 seconds, and a tab that can be hidden. */
function setup({ skew = 0 } = {}) {
  const asked: string[] = [];
  const api: { down: boolean; lastVersion?: number | undefined; age: number; spare?: Spare } = {
    down: false,
    age: 0,
  };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).replace("/api/v1/", "");
    asked.push(
      `${Math.round(seconds())} ${path.replace(/\d{10}/, (version) => `${Number(version) - START}`)}`,
    );
    if (path === "spare" && api.spare) return Response.json(api.spare);
    if (api.down) return new Response("", { status: 503 });
    const now = Math.floor(Date.now() / 1_000) + skew;
    const version = api.lastVersion ?? now - ((now - START) % 96);
    if (path === "live") {
      return Response.json(
        // With an old picture, the API fetches a new one at once.
        {
          version,
          observedAt: version,
          nextUpdateAt: Math.max(now + 2, version + 96),
          answeredAt: Date.now() / 1_000 + skew - api.age,
          source: "simulated",
        },
        // Like Vercel's own pages: the current time, however old the answer is.
        { headers: { date: new Date(now * 1_000).toUTCString(), age: String(api.age) } },
      );
    }
    return new Response(encodeSnapshot(Number(path.split("/")[1]), [AIRLINER]));
  });
  const page = visiblePage();
  const show = (visible: boolean) => {
    page.hidden = !visible;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const feed = createLiveFeed({ fetch, page: () => page });
  return { feed, asked, api, show, fetch };
}

test("asks once per update, and downloads each picture once", async () => {
  const { feed, asked } = setup();
  const stop = feed.start();
  await vi.advanceTimersByTimeAsync(200_000);
  expect(asked).toEqual([
    "0 live",
    "0 snapshots/0/world",
    "96 live",
    "96 snapshots/96/world",
    "192 live",
    "192 snapshots/192/world",
  ]);
  expect(feed.state().latest?.snapshot).toMatchObject({ observedAt: START + 192, count: 1 });

  stop();
  await vi.advanceTimersByTimeAsync(200_000);
  expect(asked).toHaveLength(6);
});

test("the first visitor after a quiet spell gets new positions within a few seconds", async () => {
  const { feed, asked, api } = setup();
  api.lastVersion = START - 7_200;
  feed.start();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(feed.state().latest?.live.version).toBe(START - 7_200);
  api.lastVersion = undefined;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(feed.state().latest?.live.version).toBe(START);
  expect(asked).toHaveLength(4);
});

test("a hidden tab asks nothing, and catches up with one request when it is seen again", async () => {
  const { feed, asked, show } = setup();
  feed.start();
  await vi.advanceTimersByTimeAsync(10_000);
  show(false);
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(asked).toHaveLength(2);
  show(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(asked.slice(2)).toEqual(["3610 live", "3610 snapshots/3552/world"]);
});

test("looking away and back before the next update costs nothing", async () => {
  const { feed, asked, show } = setup();
  feed.start();
  await vi.advanceTimersByTimeAsync(10_000);
  for (const visible of [false, true, false, true]) show(visible);
  await vi.advanceTimersByTimeAsync(80_000);
  expect(asked).toHaveLength(2);
});

test("a tab opened in the background waits until it is seen", async () => {
  const { feed, asked, show } = setup();
  show(false);
  feed.start();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toEqual([]);
  show(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(asked[0]).toBe("60 live");
});

test("keeps the last picture while the API is down, and tries again less and less often", async () => {
  const { feed, asked, api } = setup();
  feed.start();
  await vi.advanceTimersByTimeAsync(1_000);
  api.down = true;
  await vi.advanceTimersByTimeAsync(299_000);
  expect(asked.slice(2)).toEqual([
    "96 live",
    "98 live",
    "102 live",
    "110 live",
    "126 live",
    "158 live",
    "218 live",
    "278 live",
  ]);
  expect(feed.state()).toMatchObject({ failing: true, latest: { live: { version: START } } });

  api.down = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(feed.state()).toMatchObject({ failing: false, latest: { live: { version: START + 288 } } });
});

test("gives up on a request that never ends, and asks again", async () => {
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timeout.signal);
  const { asked, fetch } = setup();
  const answer = fetch.getMockImplementation();
  const hanging = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (hanging.mock.calls.length > 1 && answer) return answer(input);
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  });
  const feed = createLiveFeed({ fetch: hanging, page: () => visiblePage() });
  feed.start();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(hanging).toHaveBeenCalledTimes(1);
  timeout.abort();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(asked).toEqual(["32 live", "32 snapshots/0/world"]);
  expect(feed.state().latest).not.toBeNull();
});

test("an API that has just started is not called a failure, and is asked again soon", async () => {
  const { feed, asked, api } = setup();
  api.down = true;
  feed.start();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(feed.state()).toEqual({ latest: null, failing: false });
  api.down = false;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(asked).toEqual(["0 live", "2 live", "2 snapshots/0/world"]);
});

test("asks less and less often while an update is due and doesn't come", async () => {
  const { feed, asked, api } = setup();
  api.lastVersion = START;
  feed.start();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(asked.slice(2).map((one) => Number.parseInt(one, 10))).toEqual([
    96, 98, 102, 110, 126, 158, 218, 278,
  ]);
  api.lastVersion = undefined;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(feed.state().latest?.live.version, "and comes back to its pace").toBe(START + 288);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(feed.state().latest?.live.version).toBe(START + 384);
});

test("with nothing else to show it takes the spare copy, until there is something newer", async () => {
  const { feed, asked, api } = setup();
  const old = START - 1_200;
  const live = {
    version: old,
    observedAt: old,
    nextUpdateAt: old,
    answeredAt: old,
    source: "simulated",
  } as const;
  api.spare = { live, world: Buffer.from(encodeSnapshot(old, [AIRLINER, AIRLINER])).toString("base64") };
  api.down = true;
  feed.start();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(asked).toEqual(["0 live", "2 live", "2 spare"]);
  expect(feed.state()).toMatchObject({ failing: true, latest: { snapshot: { observedAt: old, count: 2 } } });
  await vi.advanceTimersByTimeAsync(4_000);
  expect(asked.at(-1), "once is enough").toBe("6 live");

  api.down = false;
  await vi.advanceTimersByTimeAsync(8_000);
  expect(feed.state()).toMatchObject({ failing: false, latest: { live: { version: START } } });
});

test.each([
  [30, 0],
  [-30, 0],
  [0, 0],
  [30, 90],
])("a clock %i seconds off is corrected, also by an answer %i seconds old", async (skew, age) => {
  const { feed, api } = setup({ skew });
  api.age = age;
  feed.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(Math.abs(feed.now() - (START + skew))).toBeLessThanOrEqual(0.5);
});
