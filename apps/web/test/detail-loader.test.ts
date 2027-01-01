import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDetailLoader } from "../lib/detail-loader.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
afterEach(() => void vi.useRealTimers());

const NAME = "wait for a test";

/** Requests take 200 ms, and fail while the server is down. */
function setup() {
  const waits: number[] = [];
  // The fake clock comes with a timeline that records nothing.
  vi.spyOn(performance, "measure").mockImplementation((name, options) => {
    const {
      start = 0,
      end = start,
      duration = Number(end) - Number(start),
    } = options as PerformanceMeasureOptions;
    if (name === NAME) waits.push(Math.round(duration));
    return {} as PerformanceMeasure;
  });
  const log: string[] = [];
  const server = { down: false, ms: 200 };
  const loader = createDetailLoader<number, string>({
    name: NAME,
    load: async (key, { signal, priority }) => {
      log.push(`ask ${key} ${priority}`);
      signal?.addEventListener("abort", () => log.push(`cancel ${key}`));
      await new Promise((resolve) => setTimeout(resolve, server.ms));
      if (server.down) throw new Error("down");
      return `tile ${key}`;
    },
    onLoad: (_key, value) => log.push(value),
  });
  return { loader, log, server, waits };
}

const set = (...keys: number[]) => new Set(keys);

test("asks for what is in view before what will be, and for each only once", async () => {
  const { loader, log } = setup();
  loader.want(set(1, 2), set(2, 3));
  loader.want(set(1, 2), set(2, 3));
  expect(log).toEqual(["ask 1 high", "ask 2 high", "ask 3 low"]);
  await vi.advanceTimersByTimeAsync(200);
  loader.want(set(3), set(1));
  expect(log.slice(3)).toEqual(["tile 1", "tile 2", "tile 3"]);
});

test("a fast spin cancels what it has passed, and nothing from it arrives later", async () => {
  const { loader, log, server } = setup();
  server.ms = 1_000;
  for (let tile = 1; tile <= 5; tile++) {
    loader.want(set(tile), set(tile + 1));
    await vi.advanceTimersByTimeAsync(250);
  }
  loader.want(set(5), set(6));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(log.filter((line) => line.startsWith("cancel"))).toEqual([
    "cancel 1",
    "cancel 2",
    "cancel 3",
    "cancel 4",
  ]);
  expect(log.filter((line) => line.startsWith("tile"))).toEqual(["tile 5", "tile 6"]);

  // Coming back starts again.
  loader.want(set(2));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(log.slice(-2)).toEqual(["ask 2 high", "tile 2"]);
});

test("something predicted that then comes into view is not asked for again", async () => {
  const { loader, log } = setup();
  loader.want(set(1), set(2));
  await vi.advanceTimersByTimeAsync(100);
  loader.want(set(2));
  await vi.advanceTimersByTimeAsync(200);
  expect(log).toEqual(["ask 1 high", "ask 2 low", "tile 1", "tile 2"]);
});

test("what leaves the view for a moment is neither cancelled nor asked for again", async () => {
  const { loader, log } = setup();
  loader.want(set(1));
  await vi.advanceTimersByTimeAsync(50);
  loader.want(set());
  await vi.advanceTimersByTimeAsync(50);
  loader.want(set(1));
  await vi.advanceTimersByTimeAsync(200);
  expect(log).toEqual(["ask 1 high", "tile 1"]);
});

test("zooming in steps doesn't ask again for what each step predicts", async () => {
  const { loader, log, server } = setup();
  server.ms = 5_000;
  for (let step = 0; step < 4; step++) {
    loader.want(set(), set(1));
    await vi.advanceTimersByTimeAsync(50);
    loader.want(set());
    await vi.advanceTimersByTimeAsync(350);
    loader.want(set());
  }
  expect(log).toEqual(["ask 1 low"]);
  await vi.advanceTimersByTimeAsync(1_100);
  loader.want(set());
  expect(log, "a guess that didn't come true").toEqual(["ask 1 low", "cancel 1"]);
});

test("what is wanted in one frame only is cancelled too", async () => {
  const { loader, log, server } = setup();
  server.ms = 5_000;
  loader.want(set(1), set(2));
  await vi.advanceTimersByTimeAsync(300);
  loader.want(set());
  expect(log.slice(2)).toEqual(["cancel 1"]);
  await vi.advanceTimersByTimeAsync(800);
  loader.want(set());
  expect(log.slice(2)).toEqual(["cancel 1", "cancel 2"]);
});

test("a failure is tried again after a while, not at once", async () => {
  const { loader, log, server } = setup();
  server.down = true;
  loader.want(set(1));
  await vi.advanceTimersByTimeAsync(300);
  loader.want(set(1));
  expect(log).toEqual(["ask 1 high"]);
  server.down = false;
  await vi.advanceTimersByTimeAsync(5_000);
  loader.want(set(1));
  await vi.advanceTimersByTimeAsync(200);
  expect(log).toEqual(["ask 1 high", "ask 1 high", "tile 1"]);
});

test("records how long the visitor waited for each thing, the first time it came into view", async () => {
  const { loader, waits } = setup();
  loader.want(set(1), set(2));
  await vi.advanceTimersByTimeAsync(200);
  expect(waits).toEqual([200]);
  loader.want(set(2), set(3));
  expect(waits, "2 was there in time").toEqual([200, 0]);
  loader.want(set(3));
  await vi.advanceTimersByTimeAsync(150);
  loader.want(set(1));
  expect(waits, "3 never came, and 1 has been seen before").toEqual([200, 0, 150]);
});

test("stopping cancels everything", () => {
  const { loader, log } = setup();
  loader.want(set(1), set(2));
  loader.stop();
  expect(log.slice(2)).toEqual(["cancel 1", "cancel 2"]);
});
