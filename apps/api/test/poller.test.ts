import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createPoller, type PollMemory, type PollResult } from "../src/business/modules/feed/poller.ts";
import { type PositionProvider, type Positions, RateLimitedError } from "../src/data/position-provider.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MIDNIGHT = Date.UTC(2027, 0, 1);

/** Charges like OpenSky: 4,000 credits a day, back at a fixed hour, refusing when they run out. */
function fakeOpenSky(options: { spent?: number; reportsCredits?: boolean; refillHour?: number } = {}) {
  const firstRefill = MIDNIGHT + (options.refillHour ?? 0) * HOUR;
  const today = () => Math.floor((Date.now() - firstRefill) / (24 * HOUR));
  const state = { left: 4_000 - (options.spent ?? 0), day: today(), polls: [] as number[], broken: false };
  const provider: PositionProvider = {
    name: "opensky",
    allowance: { creditsPerDay: 4_000, creditsPerPoll: 4, reservedCredits: 400, minSeconds: 5 },
    async fetchPositions(): Promise<Positions> {
      const day = today();
      if (day > state.day) Object.assign(state, { day, left: 4_000 });
      state.polls.push(Date.now());
      if (state.left < 4)
        throw new RateLimitedError((firstRefill + (day + 1) * 24 * HOUR - Date.now()) / 1_000);
      state.left -= 4;
      if (state.broken) throw new Error("OpenSky is down");
      const creditsLeft = options.reportsCredits === false ? null : state.left;
      return { observedAt: Math.floor(Date.now() / 1_000), aircraft: [], creditsLeft };
    },
  };
  return { provider, state };
}

function start(openSky: ReturnType<typeof fakeOpenSky>, known?: Partial<PollMemory>) {
  const results: PollResult[] = [];
  const memory = known && {
    lastPollAt: Date.now(),
    creditsLeft: 4_000,
    refillAt: null,
    refusedUntil: null,
    ...known,
  };
  const poller = createPoller({
    provider: openSky.provider,
    onPoll: async (result) => void results.push(result),
    memory,
    random: () => 1,
  });
  /** Lets time pass with this many people watching, each asking once a minute. */
  const watch = async (duration: number, viewers = 1) => {
    for (const end = Date.now() + duration; Date.now() < end; ) {
      for (let i = 0; i < viewers; i++) poller.wake();
      await vi.advanceTimersByTimeAsync(Math.min(MINUTE, end - Date.now()));
    }
  };
  return { poller, results, watch };
}

beforeEach(() => void vi.useFakeTimers({ now: MIDNIGHT }));
afterEach(() => void vi.useRealTimers());

describe("the budget", () => {
  test.each([
    ["the provider reports its credits", true],
    ["we have to count them ourselves", false],
  ])("a day of constant viewing leaves the reserve untouched when %s", async (_name, reportsCredits) => {
    const openSky = fakeOpenSky({ reportsCredits });
    await start(openSky).watch(24 * HOUR - 1);
    expect(openSky.state.left).toBeGreaterThanOrEqual(400);
    expect(openSky.state.polls.length).toBeGreaterThan(850); // and the budget isn't wasted either
  });

  test("1,000 viewers cause no more polls than 1", async () => {
    const [one, thousand] = [fakeOpenSky(), fakeOpenSky()];
    await start(one).watch(HOUR, 1);
    vi.setSystemTime(MIDNIGHT);
    await start(thousand).watch(HOUR, 1_000);
    expect(thousand.state.polls).toEqual(one.state.polls);
  });

  test("believes the provider when something else spent our credits", async () => {
    const openSky = fakeOpenSky({ spent: 3_000 });
    await start(openSky).watch(24 * HOUR - 1);
    expect(openSky.state.left).toBeGreaterThanOrEqual(400);
  });

  test("carries on with a full allowance after midnight", async () => {
    const openSky = fakeOpenSky();
    const { watch } = start(openSky);
    await watch(24 * HOUR - 1);
    const firstDay = openSky.state.polls.length;
    await watch(24 * HOUR);
    expect(openSky.state.polls.length - firstDay).toBeGreaterThan(850);
    expect(openSky.state.left).toBeGreaterThanOrEqual(400);
  });
});

test("learns when the credits really come back", async () => {
  const openSky = fakeOpenSky({ refillHour: 6 });
  await start(openSky).watch(72 * HOUR);
  const gaps = openSky.state.polls.slice(1).map((time, i) => time - (openSky.state.polls[i] ?? 0));
  expect(Math.max(...gaps), "never goes quiet").toBeLessThanOrEqual(5 * MINUTE);
  expect(openSky.state.polls.length).toBeGreaterThan(2_600);
});

test("looks again within the hour when its credits are gone, in case they are back", async () => {
  vi.setSystemTime(MIDNIGHT + HOUR);
  const openSky = fakeOpenSky();
  const { poller } = start(openSky, { lastPollAt: Date.now(), creditsLeft: 390 });
  poller.wake();
  expect(poller.nextPollAt()).toBe(Date.now() + HOUR);
});

describe("when nobody is watching", () => {
  test("never polls before the first viewer", async () => {
    const openSky = fakeOpenSky();
    const { poller } = start(openSky);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(openSky.state.polls).toEqual([]);
    expect(poller.nextPollAt()).toBeNull();
  });

  test("stops within 5 minutes of the last viewer leaving, and starts again with the next", async () => {
    const openSky = fakeOpenSky();
    const { poller, watch } = start(openSky);
    await watch(10 * MINUTE);
    const leftAt = Date.now();
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect((openSky.state.polls.at(-1) ?? 0) - leftAt).toBeLessThanOrEqual(5 * MINUTE);
    expect(poller.nextPollAt()).toBeNull();

    const before = openSky.state.polls.length;
    await watch(1_000);
    expect(openSky.state.polls.length).toBe(before + 1);
  });

  test("leaving and coming back over and over can't force extra polls", async () => {
    const openSky = fakeOpenSky();
    const { poller } = start(openSky);
    for (let visit = 0; visit < 600; visit++) {
      poller.wake();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(openSky.state.polls.length).toBeLessThanOrEqual(7); // 600 s at one poll per 96 s
  });
});

describe("when the provider fails", () => {
  test("keeps trying, ever more rarely, without going over budget", async () => {
    vi.setSystemTime(MIDNIGHT + 23 * HOUR); // late in an idle day, the budget alone would allow fast polling
    const openSky = fakeOpenSky();
    openSky.state.broken = true;
    const { results, watch } = start(openSky);
    await watch(40 * MINUTE);
    const gaps = openSky.state.polls
      .slice(1)
      .map((time, i) => (time - (openSky.state.polls[i] ?? 0)) / 1_000);
    expect(gaps).toEqual([10, 20, 40, 80, 160, 320, 600, 600]);
    expect(results[0]?.outcome).toEqual({ error: "OpenSky is down" });

    openSky.state.broken = false;
    await watch(10 * MINUTE);
    expect(results.at(-1)?.outcome).toHaveProperty("positions");
    const [secondLast = 0, last = 0] = openSky.state.polls.slice(-2);
    expect(last - secondLast, "back to the normal pace").toBeLessThan(MINUTE);
  });

  test("waits exactly as long as the provider says when refused", async () => {
    const openSky = fakeOpenSky({ spent: 3_998 });
    const { poller, watch } = start(openSky);
    await watch(20 * HOUR);
    expect(openSky.state.polls).toHaveLength(1);
    expect(poller.nextPollAt()).toBe(MIDNIGHT + 24 * HOUR);
    await watch(4 * HOUR + MINUTE);
    expect(openSky.state.polls[1]).toBe(MIDNIGHT + 24 * HOUR);
  });

  test("doesn't hammer a provider that refuses without a waiting time", async () => {
    const openSky = fakeOpenSky();
    let asked = 0;
    openSky.provider.fetchPositions = () => {
      asked++;
      return Promise.reject(new RateLimitedError(0));
    };
    await start(openSky).watch(MINUTE);
    expect(asked).toBeLessThanOrEqual(7);
  });

  test("a short refusal doesn't change the pace for the rest of the day", async () => {
    vi.setSystemTime(MIDNIGHT + 22 * HOUR);
    const openSky = fakeOpenSky({ spent: 2_000 });
    const answer = openSky.provider.fetchPositions;
    openSky.provider.fetchPositions = () => {
      openSky.provider.fetchPositions = answer;
      return Promise.reject(new RateLimitedError(60));
    };
    const { poller, watch } = start(openSky, { lastPollAt: Date.now() - HOUR, creditsLeft: 2_000 });
    await watch(2 * MINUTE);
    // 1,600 credits over 2 hours is one poll every 18 s.
    expect((poller.nextPollAt() ?? 0) - (openSky.state.polls.at(-1) ?? 0)).toBeLessThan(20_000);
  });

  test("a failed poll that wasn't charged doesn't look like a refill", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const openSky = fakeOpenSky({ spent: 2_000 });
    const answer = openSky.provider.fetchPositions;
    openSky.provider.fetchPositions = () => Promise.reject(new Error("never reached OpenSky"));
    const { poller, watch } = start(openSky, { lastPollAt: Date.now() - HOUR, creditsLeft: 2_000 });
    await watch(MINUTE);
    openSky.provider.fetchPositions = answer;
    await watch(5 * MINUTE);
    // 1,600 credits over 12 hours is one poll every 108 s. Spread over a whole day it would be 216 s.
    expect((poller.nextPollAt() ?? 0) - (openSky.state.polls.at(-1) ?? 0)).toBeLessThan(115_000);
  });

  test("gives up on a provider that never answers", async () => {
    const openSky = fakeOpenSky();
    openSky.provider.fetchPositions = (signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    const { results, watch } = start(openSky);
    await watch(MINUTE);
    expect(results).toHaveLength(1);
    expect(results[0]?.outcome).toHaveProperty("error");
  });
});

describe("after a restart", () => {
  test("remembers the last poll and the credits", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const openSky = fakeOpenSky();
    const { poller } = start(openSky, { lastPollAt: Date.now() - 10_000, creditsLeft: 2_200 });
    poller.wake();
    // 1,800 credits over 12 hours is one poll every 96 s, and 10 of those have passed.
    expect(poller.nextPollAt()).toBe(Date.now() + 86_000);
  });

  test("remembers when the credits really come back, and how long it was told to wait", async () => {
    vi.setSystemTime(MIDNIGHT + 7 * HOUR);
    const learned = { lastPollAt: Date.now(), creditsLeft: 4_000, refillAt: MIDNIGHT + 30 * HOUR };
    const paced = start(fakeOpenSky(), learned).poller;
    paced.wake();
    // 3,600 credits over the 23 hours until the real refill, not the 17 until midnight.
    expect(((paced.nextPollAt() ?? 0) - Date.now()) / 1_000).toBeCloseTo(92, 0);

    const refused = start(fakeOpenSky(), { ...learned, refusedUntil: Date.now() + 30_000 }).poller;
    refused.wake();
    expect(refused.nextPollAt()).toBe(Date.now() + 30_000);
  });

  test("knows that yesterday's credits came back", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const openSky = fakeOpenSky();
    const { poller } = start(openSky, { lastPollAt: MIDNIGHT - HOUR, creditsLeft: 0 });
    poller.wake();
    expect(poller.nextPollAt()).toBe(Date.now());
  });
});

test("nothing happens after it is stopped", async () => {
  const openSky = fakeOpenSky();
  const { poller, watch } = start(openSky);
  await watch(MINUTE);
  await poller.stop();
  await watch(HOUR);
  expect(openSky.state.polls).toHaveLength(1);
  expect(poller.nextPollAt()).toBeNull();
});

test("stopping during a poll still reports it, because it may have been charged", async () => {
  const openSky = fakeOpenSky();
  openSky.provider.fetchPositions = () => new Promise(() => {}); // ignores the signal, too
  const { poller, results } = start(openSky);
  poller.wake();
  await vi.advanceTimersByTimeAsync(500);
  await poller.stop();
  expect(results).toMatchObject([{ startedAt: MIDNIGHT, creditsLeft: 3_996 }]);
});
