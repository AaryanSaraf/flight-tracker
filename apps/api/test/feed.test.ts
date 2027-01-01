import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFeed, type PollResult } from "../src/business/modules/feed/index.ts";
import type { PollState } from "../src/data/feed-store.ts";
import { type PositionProvider, type Positions, RateLimitedError } from "../src/data/position-provider.ts";
import { createMemoryFeedStore } from "./support/memory-stores.ts";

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

function start(openSky: ReturnType<typeof fakeOpenSky>, known?: Partial<PollState>) {
  const results: PollResult[] = [];
  const store = createMemoryFeedStore(
    known && {
      revision: 1,
      lastPollAt: Date.now(),
      creditsLeft: 4_000,
      refillAt: (Math.floor((known.lastPollAt ?? Date.now()) / (24 * HOUR)) + 1) * 24 * HOUR,
      failures: 0,
      retryAt: null,
      refusedUntil: null,
      busyUntil: null,
      spareSavedAt: null,
      ...known,
    },
  );
  const feed = createFeed({ provider: openSky.provider, store, random: () => 1 });
  const state = async () => (await store.newest("opensky")).poll;
  /** Null while a poll is under way. */
  const nextPollAt = async () => feed.nextPollAt(await state());
  const visit = async () => {
    const result = await feed.poll(await state());
    if (!result) return;
    results.push(result);
    await store.change("opensky", result.state);
  };
  /** Lets time pass with this many people watching, each asking when the next picture is due. */
  const watch = async (duration: number, viewers = 1) => {
    for (const end = Date.now() + duration; Date.now() < end; ) {
      for (let i = 0; i < viewers; i++) void visit();
      await vi.advanceTimersByTimeAsync(0);
      const wait = ((await nextPollAt()) ?? 0) - Date.now();
      await vi.advanceTimersByTimeAsync(Math.min(Math.max(wait, 1_000), end - Date.now()));
    }
  };
  return { feed, store, results, state, nextPollAt, visit, watch };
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
  const { nextPollAt } = start(openSky, { lastPollAt: Date.now(), creditsLeft: 390 });
  expect(await nextPollAt()).toBe(Date.now() + HOUR);
});

describe("when nobody is watching", () => {
  test("nothing is spent, and the next viewer starts it again at once", async () => {
    const openSky = fakeOpenSky();
    const { watch } = start(openSky);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(openSky.state.polls).toEqual([]);
    await watch(10 * MINUTE);
    const before = openSky.state.polls.length;
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(openSky.state.polls.length).toBe(before);
    await watch(1_000);
    expect(openSky.state.polls.length).toBe(before + 1);
  });

  test("leaving and coming back over and over can't force extra polls", async () => {
    const openSky = fakeOpenSky();
    const { visit } = start(openSky);
    for (let second = 0; second < 600; second++) {
      await visit();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(openSky.state.polls.length).toBeLessThanOrEqual(7); // 600 s at one poll per 96 s
  });
});

describe("with many copies of the API", () => {
  test("50 that look at the same moment poll once, and pay once", async () => {
    const openSky = fakeOpenSky();
    const { store, state } = start(openSky);
    const seen = await state();
    const copies = Array.from({ length: 50 }, () => createFeed({ provider: openSky.provider, store }));
    const results = await Promise.all(copies.map((copy) => copy.poll(seen)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(openSky.state.polls).toHaveLength(1);
    expect((await state())?.creditsLeft).toBe(3_996);
  });

  test("if one vanishes during its poll, the credits stay counted and another takes over", async () => {
    const openSky = fakeOpenSky();
    const answer = openSky.provider.fetchPositions;
    openSky.provider.fetchPositions = () => new Promise(() => {});
    const { visit, state, nextPollAt } = start(openSky);
    void visit();
    await vi.advanceTimersByTimeAsync(1_000);
    expect([(await state())?.creditsLeft, await nextPollAt()]).toEqual([3_996, null]);

    openSky.provider.fetchPositions = answer;
    // What a copy that has vanished leaves behind: nobody ends its poll.
    const other = start(openSky, { ...(await state()) });
    await other.visit();
    expect(openSky.state.polls, "not yet").toHaveLength(0);
    await other.watch(2 * MINUTE);
    expect(openSky.state.polls.length).toBeGreaterThanOrEqual(1);
  });

  test("one that took too long can't undo what happened since", async () => {
    const openSky = fakeOpenSky();
    const { feed, store, state } = start(openSky);
    const late = await feed.poll(await state());
    const newer = await store.change("opensky", { ...((await state()) as PollState), creditsLeft: 123 });
    expect(newer?.creditsLeft).toBe(123);
    expect(late && (await store.change("opensky", late.state))).toBeNull();
    expect((await state())?.creditsLeft).toBe(123);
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
    const { nextPollAt, watch } = start(openSky);
    await watch(20 * HOUR);
    expect(openSky.state.polls).toHaveLength(1);
    expect(await nextPollAt()).toBe(MIDNIGHT + 24 * HOUR);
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
    const { nextPollAt, watch } = start(openSky, { lastPollAt: Date.now() - HOUR, creditsLeft: 2_000 });
    await watch(2 * MINUTE);
    // 1,600 credits over 2 hours is one poll every 18 s.
    expect(((await nextPollAt()) ?? 0) - (openSky.state.polls.at(-1) ?? 0)).toBeLessThan(20_000);
  });

  test("a failed poll that wasn't charged doesn't look like a refill", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const openSky = fakeOpenSky({ spent: 2_000 });
    const answer = openSky.provider.fetchPositions;
    openSky.provider.fetchPositions = () => Promise.reject(new Error("never reached OpenSky"));
    const { nextPollAt, watch } = start(openSky, { lastPollAt: Date.now() - HOUR, creditsLeft: 2_000 });
    await watch(MINUTE);
    openSky.provider.fetchPositions = answer;
    await watch(5 * MINUTE);
    // 1,600 credits over 12 hours is one poll every 108 s. Spread over a whole day it would be 216 s.
    expect(((await nextPollAt()) ?? 0) - (openSky.state.polls.at(-1) ?? 0)).toBeLessThan(115_000);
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

describe("what was learned earlier, perhaps by another copy", () => {
  test("the last poll and the credits", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const { nextPollAt } = start(fakeOpenSky(), { lastPollAt: Date.now() - 10_000, creditsLeft: 2_200 });
    // 1,800 credits over 12 hours is one poll every 96 s, and 10 of those have passed.
    expect(await nextPollAt()).toBe(Date.now() + 86_000);
  });

  test("when the credits really come back, and how long it was told to wait", async () => {
    vi.setSystemTime(MIDNIGHT + 7 * HOUR);
    const learned = { lastPollAt: Date.now(), creditsLeft: 4_000, refillAt: MIDNIGHT + 30 * HOUR };
    const paced = await start(fakeOpenSky(), learned).nextPollAt();
    // 3,600 credits over the 23 hours until the real refill, not the 17 until midnight.
    expect(((paced ?? 0) - Date.now()) / 1_000).toBeCloseTo(92, 0);

    const refused = start(fakeOpenSky(), { ...learned, refusedUntil: Date.now() + 30_000 });
    expect(await refused.nextPollAt()).toBe(Date.now() + 30_000);
  });

  test("yesterday's credits came back", async () => {
    vi.setSystemTime(MIDNIGHT + 12 * HOUR);
    const { nextPollAt } = start(fakeOpenSky(), { lastPollAt: MIDNIGHT - HOUR, creditsLeft: 0 });
    expect(await nextPollAt()).toBe(Date.now());
  });
});
