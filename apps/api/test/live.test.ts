import { brotliDecompressSync } from "node:zlib";
import { liveSchema, readCallsigns, readSnapshot } from "@flight-tracker/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FeedStore } from "../src/data/feed-store.ts";
import type { PositionProvider } from "../src/data/position-provider.ts";
import { createSimulated } from "../src/data/providers/simulated.ts";
import { createTestApi } from "./support/api.ts";

const START = Date.UTC(2027, 0, 1);

beforeEach(() => void vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout"] }));
afterEach(() => void vi.useRealTimers());

function counted(provider = createSimulated({ count: 50 })) {
  const state = { polls: 0, broken: false };
  const counting: PositionProvider = {
    ...provider,
    fetchPositions(signal) {
      state.polls++;
      if (state.broken) return Promise.reject(new Error("down"));
      return provider.fetchPositions(signal);
    },
  };
  return { provider: counting, state };
}

describe("GET /v1/live", () => {
  test("the first viewer starts the feed, and gets a picture moments later", async () => {
    const server = await createTestApi();
    const early = await server.inject("/v1/live");
    expect([early.statusCode, early.headers["retry-after"], early.headers["cache-control"]]).toEqual([
      503,
      "2",
      "no-store",
    ]);

    await vi.advanceTimersByTimeAsync(2_000);
    const response = await server.inject("/v1/live");
    expect(response.headers["cache-control"]).toBe("public, max-age=3");
    expect(liveSchema.parse(response.json())).toEqual({
      version: START / 1_000,
      observedAt: START / 1_000,
      // One poll every 96.1 s once the first is paid for, rounded up, and 2 s for the poll itself.
      nextUpdateAt: START / 1_000 + 97 + 2,
      source: "simulated",
    });
  });

  test("asking at nextUpdateAt finds a newer version", async () => {
    const server = await createTestApi();
    await server.inject("/v1/live");
    await vi.advanceTimersByTimeAsync(2_000);
    const first = liveSchema.parse((await server.inject("/v1/live")).json());
    await vi.advanceTimersByTimeAsync(first.nextUpdateAt * 1_000 - Date.now());
    const second = liveSchema.parse((await server.inject("/v1/live")).json());
    expect(second.version).toBeGreaterThan(first.version);
  });

  test("1,000 viewers cause no more upstream calls than 1", async () => {
    const pollsFor = async (viewers: number) => {
      vi.setSystemTime(START);
      const { provider, state } = counted();
      const server = await createTestApi({ provider });
      for (let minute = 0; minute < 10; minute++) {
        await Promise.all(Array.from({ length: viewers }, () => server.inject("/v1/live")));
        await vi.advanceTimersByTimeAsync(60_000);
      }
      await server.close();
      return state.polls;
    };
    const one = await pollsFor(1);
    expect(one).toBe(7); // 10 minutes at one poll every 96 seconds
    expect(await pollsFor(1_000)).toBe(one);
  });

  test("keeps the last picture, with its real age, while the source is down", async () => {
    const { provider, state } = counted();
    const server = await createTestApi({ provider });
    await server.inject("/v1/live");
    await vi.advanceTimersByTimeAsync(2_000);
    state.broken = true;
    for (let minute = 0; minute < 60; minute++) {
      await server.inject("/v1/live");
      await vi.advanceTimersByTimeAsync(60_000);
    }
    const live = liveSchema.parse((await server.inject("/v1/live")).json());
    expect(live.observedAt).toBe(START / 1_000);
    expect((await server.inject(`/v1/snapshots/${live.version}/world`)).statusCode).toBe(200);
    expect(state.polls).toBeGreaterThan(3);
  });
});

test("a picture that can't be read is skipped, and the next one still arrives", async () => {
  const provider = createSimulated({ count: 50 });
  const good = provider.fetchPositions;
  let polls = 0;
  provider.fetchPositions = async (signal) => {
    const positions = await good(signal);
    return polls++ === 0 ? { ...positions, aircraft: [null as never] } : positions;
  };
  const warnings: string[] = [];
  const server = await createTestApi({ provider, warn: (_problem, message) => warnings.push(message) });
  await server.inject("/v1/live");
  await vi.advanceTimersByTimeAsync(100_000);
  expect((await server.inject("/v1/live")).statusCode).toBe(200);
  expect(warnings).toEqual(["The positions could not be published"]);
});

describe.each(["world", "callsigns"])("GET /v1/snapshots/:version/%s", (part) => {
  async function serverWithPicture() {
    const provider = createSimulated({ count: 50 });
    const { aircraft } = await provider.fetchPositions(new AbortController().signal);
    const flying = aircraft.filter((one) => !one.onGround).length;
    const server = await createTestApi({ provider });
    await server.inject("/v1/live");
    await vi.advanceTimersByTimeAsync(1_000);
    return { server, flying, url: `/v1/snapshots/${START / 1_000}/${part}` };
  }

  test("can be cached for ever, and is compressed for browsers that can read it", async () => {
    const { server, flying, url } = await serverWithPicture();
    const plain = await server.inject({ url });
    expect(plain.headers).toMatchObject({
      "cache-control": "public, max-age=31536000, immutable",
      "content-type": "application/octet-stream",
      vary: "accept-encoding",
    });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    const { buffer } = Uint8Array.from(plain.rawPayload);
    if (part === "world") expect(readSnapshot(buffer).count).toBe(flying);
    else expect(readCallsigns(buffer, flying)).toHaveLength(8 * flying);

    const small = await server.inject({ url, headers: { "accept-encoding": "gzip, deflate, br, zstd" } });
    expect(small.headers["content-encoding"]).toBe("br");
    expect(brotliDecompressSync(small.rawPayload)).toEqual(plain.rawPayload);

    const refused = await server.inject({ url, headers: { "accept-encoding": "gzip, br;q=0" } });
    expect(refused.headers["content-encoding"]).toBeUndefined();
  });

  test.each(["1", "latest", "-5", "1e99"])(
    "version %s is not found, and that isn't cached",
    async (version) => {
      const { server } = await serverWithPicture();
      const response = await server.inject(`/v1/snapshots/${version}/${part}`);
      expect([response.statusCode, response.headers["cache-control"]]).toEqual([404, "no-store"]);
    },
  );
});

test("viewers don't notice that the database is down", async () => {
  const down = () => Promise.reject(new Error("database is down"));
  const store: FeedStore = { savePoll: down, saveSnapshot: down, lastPoll: down, lastSnapshot: down };
  const warnings: string[] = [];
  const server = await createTestApi({ store, warn: (_problem, message) => warnings.push(message) });
  await server.inject("/v1/live");
  await vi.advanceTimersByTimeAsync(1_000);
  expect((await server.inject("/v1/live")).statusCode).toBe(200);
  expect(warnings).toHaveLength(4);
});
