import { encodeCallsigns, encodeSnapshot, type SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, type Page, type PlaywrightWorkerArgs, test } from "@playwright/test";

const AIRCRAFT = 10_000;
/** About a good mobile connection. */
const LATENCY_MS = 100;
const BYTES_PER_SECOND = 10_000_000 / 8;
const TARGETS = { frameMs: 16.7, blockMs: 50, downloadKB: 600 };
/** The middle of the globe, which has the panel to its left. */
const MIDDLE = { x: 928, y: 480 };

/** The same invented aircraft every time, spread over the whole Earth. */
function traffic(): SnapshotAircraft[] {
  const golden = (1 + Math.sqrt(5)) / 2;
  return Array.from({ length: AIRCRAFT }, (_, i) => ({
    icao24: (0x100000 + i).toString(16),
    latitude: (Math.asin(1 - (2 * i + 1) / AIRCRAFT) * 180) / Math.PI,
    longitude: ((i / golden) % 1) * 360 - 180,
    altitudeFeet: 35_000,
    headingDegrees: (i * 7) % 360,
    groundSpeedKnots: 480,
    climbFeetPerMinute: 0,
    positionAgeSeconds: i % 15,
    onGround: false,
  }));
}

/** As many airlines and airports as 8,177 real aircraft had, and a known route for three in four of them. */
function flights() {
  const code = (i: number, letters: number) =>
    Array.from({ length: letters }, (_, at) =>
      String.fromCharCode(65 + (Math.floor(i / 26 ** at) % 26)),
    ).join("");
  const airports = Array.from({ length: 985 }, (_, i) => ({
    iata: code(i, 3),
    icao: `X${code(i, 3)}`,
    name: `Airport number ${i}`,
    city: `City ${i}`,
    latitude: ((i * 37) % 130) - 60,
    longitude: ((i * 71) % 360) - 180,
  }));
  const airlines = Array.from({ length: 538 }, (_, i) => ({
    icao: code(i, 3),
    iata: code(i, 2),
    name: `Airline number ${i}`,
  }));
  const end = (step: number) =>
    Array.from({ length: AIRCRAFT }, (_, i) => (i % 4 === 0 ? -1 : (i * step) % airports.length));
  return {
    callsigns: Array.from({ length: AIRCRAFT }, (_, i) => `${code(i % airlines.length, 3)}${i}`),
    table: { airlines, airports, from: end(7), to: end(11) },
  };
}

/** Answers like the API, with a new version every `updateSeconds` until told to stop. */
async function invent(page: Page, updateSeconds: number) {
  const aircraft = traffic();
  const { callsigns, table } = flights();
  let stopped = false;
  let served = 0;
  const version = () => {
    if (!stopped) served = Math.floor(Date.now() / 1_000 / updateSeconds) * updateSeconds;
    return served;
  };
  await page.route("**/api/v1/live", (route) =>
    route.fulfill({
      headers: { date: new Date().toUTCString() },
      json: {
        version: version(),
        observedAt: version(),
        nextUpdateAt: version() + updateSeconds,
        source: "simulated",
      },
    }),
  );
  await page.route("**/api/v1/snapshots/*/world", (route) => {
    const observedAt = Number(new URL(route.request().url()).pathname.split("/").at(-2));
    return route.fulfill({
      contentType: "application/octet-stream",
      body: Buffer.from(encodeSnapshot(observedAt, aircraft)),
    });
  });
  await page.route("**/api/v1/snapshots/*/callsigns", async (route) => {
    // The land comes from a real server, over the slow network below. This answer doesn't.
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    await route.fulfill({
      contentType: "application/octet-stream",
      body: Buffer.from(encodeCallsigns(callsigns)),
    });
  });
  await page.route("**/api/v1/snapshots/*/flights", (route) => route.fulfill({ json: table }));
  await page.route("**/api/v1/aircraft/*", (route) => {
    const i = Number.parseInt(route.request().url().slice(-6), 16) - 0x100000;
    const airport = (at = -1) => table.airports[at] ?? [];
    return route.fulfill({
      json: {
        registration: "N12345",
        type: "BOEING 777-300ER",
        path: Array.from({ length: 300 }, (_, i) => [i / 10, i / 5]),
        // With a leg before and after this one, which is the most there is to draw.
        stops: [airport(1), airport(table.from[i]), airport(table.to[i]), airport(2)].flat(),
      },
    });
  });
  return {
    stop() {
      stopped = true;
    },
  };
}

/** Counts what the page does from its first script on. */
async function instrument(page: Page) {
  await page.addInitScript(() => {
    const counts = {
      blocks: [] as number[],
      frames: [] as number[],
      drawn: 0,
      draws: 0,
      releasedAt: 0,
      gpu: [] as number[],
    };
    Object.assign(window, { counts });
    window.addEventListener("pointerup", () => {
      counts.releasedAt = performance.now();
    });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) counts.blocks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });

    // How long the GPU itself works on each frame. Unlike the time between frames, this doesn't depend on the
    // screen, or on Chrome halving the frame rate to save an almost empty battery.
    let timing = false;
    let unread: WebGLQuery[] = [];
    function timeFrame(gl: WebGL2RenderingContext) {
      const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
      const query = gl.createQuery();
      if (!timer || timing || !query) return;
      timing = true;
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      // three.js draws a whole frame in one go, so this runs right after it.
      queueMicrotask(() => {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        timing = false;
        unread = [...unread, query].filter((one) => {
          if (!gl.getQueryParameter(one, gl.QUERY_RESULT_AVAILABLE)) return true;
          counts.gpu.push(gl.getQueryParameter(one, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(one);
          return false;
        });
      });
    }

    let drewThisFrame = false;
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ] as const) {
      const original = WebGL2RenderingContext.prototype[name] as (...args: number[]) => void;
      WebGL2RenderingContext.prototype[name] = function (this: WebGL2RenderingContext, ...args: number[]) {
        if (!timing) timeFrame(this);
        counts.draws++;
        drewThisFrame = true;
        return original.apply(this, args);
      };
    }
    let last = performance.now();
    const tick = (now: number) => {
      counts.frames.push(now - last);
      last = now;
      if (drewThisFrame) {
        counts.drawn++;
      }
      drewThisFrame = false;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

type Counts = {
  blocks: number[];
  frames: number[];
  drawn: number;
  draws: number;
  releasedAt: number;
  gpu: number[];
};
const read = (page: Page) => page.evaluate(() => (window as unknown as { counts: Counts }).counts);
const reset = (page: Page) =>
  page.evaluate(() => {
    const { counts } = window as unknown as { counts: Counts };
    counts.blocks.length = 0;
    counts.frames.length = 0;
    counts.drawn = 0;
    counts.draws = 0;
    counts.gpu.length = 0;
  });

/** The middle of an uneven number of values. */
const median = (values: number[]) => percentile(values, 0.5);
const percentile = (values: number[], share: number) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;
const longest = (values: number[]) => Math.round(Math.max(0, ...values));

async function drag(page: Page, seconds: number) {
  const until = Date.now() + seconds * 1_000;
  await page.mouse.move(MIDDLE.x, MIDDLE.y);
  await page.mouse.down();
  for (let step = 0; Date.now() < until; step++) {
    await page.mouse.move(MIDDLE.x + 250 * Math.sin(step / 25), MIDDLE.y + 60 * Math.sin(step / 40));
  }
  await page.mouse.up();
}

// A first visit is the slow one, so each load gets a new browser with nothing cached and nothing started.
test("loading", async ({ playwright, baseURL }) => {
  const loads = [];
  for (let i = 0; i < 5; i++) {
    const browser = await playwright.chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await invent(page, 60);
    await instrument(page);
    let bytes = 0;
    const network = await page.context().newCDPSession(page);
    const api = new Set<string>();
    await network.send("Network.enable");
    network.on("Network.requestWillBeSent", ({ requestId, request }) => {
      if (request.url.includes("/api/")) api.add(requestId);
    });
    network.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
      if (!api.has(requestId)) bytes += encodedDataLength;
    });
    await page.goto(baseURL ?? "");
    await expect(page.locator("canvas")).toBeVisible();
    await page.waitForTimeout(1_500);
    loads.push({ bytes, block: longest((await read(page)).blocks) });
    await browser.close();
  }
  const blocks = loads.map((load) => load.block);
  const downloadKB = Math.round(median(loads.map((load) => load.bytes)) / 1_024);
  console.table({
    "page download, KB": downloadKB,
    "longest block, ms (0 means none over 50)": median(blocks),
    "longest block, slowest of 5 loads, ms": longest(blocks),
  });
  expect.soft(median(blocks)).toBeLessThanOrEqual(TARGETS.blockMs);
  expect.soft(downloadKB).toBeLessThanOrEqual(TARGETS.downloadKB);
});

test("drawing 10,000 aircraft", async ({ page }) => {
  const updates = await invent(page, 8);
  await instrument(page);

  await page.goto("/");
  await expect(page.locator("canvas")).toBeVisible();
  await page.waitForTimeout(2_500);
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const names = gl?.getExtension("WEBGL_debug_renderer_info");
    return names ? String(gl?.getParameter(names.UNMASKED_RENDERER_WEBGL)) : "unknown";
  });

  // Long enough to include the arrival of at least one new version.
  await reset(page);
  await drag(page, 12);
  const dragging = await read(page);
  updates.stop();

  // Without a limit on frames, the browser can be seconds behind on so many mouse events.
  await page.waitForFunction(() => (window as unknown as { counts: Counts }).counts.releasedAt > 0);
  // Waits for the movement after the drag to die down, and stays shorter than the globe's 10 idle seconds.
  await page.waitForTimeout(3_000);
  await reset(page);
  await page.waitForTimeout(4_000);
  const still = await read(page);

  // Drawing again is how we know that it turns again.
  let drawn = 0;
  while (drawn < 20) {
    await reset(page);
    await page.waitForTimeout(250);
    drawn = (await read(page)).drawn;
  }
  await reset(page);
  await page.waitForTimeout(4_000);
  const turning = await read(page);

  const frameMs = percentile(dragging.frames, 0.95);
  console.table({
    GPU: gpu,
    "longest block while dragging, ms": longest(dragging.blocks),
    "frame while dragging, median ms": percentile(dragging.frames, 0.5).toFixed(1),
    "frame while dragging, 95% ms": frameMs.toFixed(1),
    "frame while turning, 95% ms": percentile(turning.frames, 0.95).toFixed(1),
    "GPU time per frame, 95% ms": percentile(turning.gpu, 0.95).toFixed(1),
    "draw calls per frame": Math.round(dragging.draws / Math.max(1, dragging.drawn)),
    "frames drawn per second, left alone": still.drawn / 4,
  });

  expect.soft(gpu, "a real GPU, or the numbers mean nothing").not.toMatch(/SwiftShader|llvmpipe/i);
  expect.soft(frameMs).toBeLessThanOrEqual(TARGETS.frameMs);
  expect.soft(longest(dragging.blocks)).toBeLessThanOrEqual(TARGETS.blockMs);
});

/**
 * At the screen's own pace, without the settings in the configuration: drawing as fast as possible fills the
 * GPU's queue, and then every question to it takes up to seconds.
 */
async function openNormally(playwright: PlaywrightWorkerArgs["playwright"]) {
  const browser = await playwright.chromium.launch({ channel: "chrome", args: [] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await invent(page, 20);
  await instrument(page);
  return { browser, page };
}

test("searching and choosing", async ({ playwright, baseURL }) => {
  const { browser, page } = await openNormally(playwright);
  await page.goto(baseURL ?? "");
  await expect(page.getByRole("listitem").first()).toBeVisible();
  await page.waitForTimeout(1_500);

  const box = page.getByRole("combobox", { name: "Search" });
  const blocks: Record<string, number> = {};
  const during = async (name: string, act: () => Promise<void>) => {
    await reset(page);
    await act();
    await page.waitForTimeout(1_500);
    blocks[`${name}, longest block, ms`] = longest((await read(page)).blocks);
  };
  await during("typing", () => box.pressSequentially("airline number 12", { delay: 60 }));
  await during("choosing an airline", () => box.press("Enter"));
  // Clicked from inside the page: working out where to click from outside blocks the page for 50 ms by itself.
  const row = page.getByRole("listitem").filter({ hasText: " to " }).first().getByRole("button");
  await during("choosing a flight", () => row.evaluate((button: HTMLElement) => button.click()));
  await expect(page.getByText("Continues to")).toBeVisible();
  await reset(page);
  await drag(page, 6);
  const { gpu, blocks: dragging } = await read(page);
  blocks["dragging with a route, longest block, ms"] = longest(dragging);
  console.table({ ...blocks, "GPU time per frame, 95% ms": percentile(gpu, 0.95).toFixed(1) });
  await browser.close();
  expect.soft(percentile(gpu, 0.95)).toBeLessThanOrEqual(TARGETS.frameMs);
  expect.soft(longest(Object.values(blocks))).toBeLessThanOrEqual(TARGETS.blockMs);
});

/** Somebody who zooms in on Africa, flicks the map around, looks along a coast, and then goes somewhere else. */
async function explore(page: Page) {
  const pause = (ms: number) => page.waitForTimeout(ms);
  const zoom = async (notches: number) => {
    for (let i = 0; i < Math.abs(notches); i++) {
      await page.mouse.wheel(0, notches > 0 ? -100 : 100);
      await pause(40);
    }
  };
  const pull = async (x: number, y: number, ms: number) => {
    const steps = Math.round(ms / 16);
    await page.mouse.move(MIDDLE.x - x / 2, MIDDLE.y - y / 2);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(MIDDLE.x - x / 2 + (x * i) / steps, MIDDLE.y - y / 2 + (y * i) / steps);
      await pause(16);
    }
    await page.mouse.up();
  };

  await page.mouse.move(MIDDLE.x, MIDDLE.y);
  await zoom(30);
  await pause(1_000);
  for (const [x, y] of [
    [-600, 0],
    [-600, 200],
    [0, 500],
    [500, 300],
    [500, 0],
    [0, -500],
  ] as const) {
    await pull(x, y, 300);
    await pause(700);
  }
  await pull(-900, 0, 2_000);
  await pause(500);
  await zoom(-20);
  await pull(-700, 100, 400);
  await pause(300);
  await zoom(25);
  await pull(600, 200, 300);
  await pause(1_500);
}

test("looking closer", async ({ playwright, baseURL }) => {
  const { browser, page } = await openNormally(playwright);
  const land = { started: 0, cancelled: 0, loaded: 0, bytes: 0 };
  const isLand = (url: string) => /\/land\/.*\.bin/.test(url);
  page.on("request", (request) => {
    if (isLand(request.url())) land.started++;
  });
  page.on("requestfailed", (request) => {
    if (isLand(request.url())) land.cancelled++;
  });
  page.on("requestfinished", async (request) => {
    if (!isLand(request.url())) return;
    land.loaded++;
    land.bytes += (await request.sizes()).responseBodySize;
  });
  await page.goto(baseURL ?? "");
  await expect(page.locator("canvas")).toBeVisible();
  await page.waitForTimeout(2_000);
  const network = await page.context().newCDPSession(page);
  await network.send("Network.enable");
  await network.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: LATENCY_MS,
    downloadThroughput: BYTES_PER_SECOND,
    uploadThroughput: BYTES_PER_SECOND,
  });

  await reset(page);
  await explore(page);
  const { gpu, blocks } = await read(page);
  const waits = (name: string) =>
    page.evaluate((of) => performance.getEntriesByName(of).map((entry) => entry.duration), name);
  const landWaits = await waits("wait for land");
  const ready = landWaits.filter((ms) => ms === 0).length;
  console.table({
    "land tiles that came into view": landWaits.length,
    "already there": `${ready}, ${Math.round((100 * ready) / landWaits.length)}%`,
    "wait for the others, median ms": Math.round(median(landWaits.filter((ms) => ms > 0))),
    "tiles loaded, cancelled": `${land.loaded}, ${land.cancelled}`,
    "tiles loaded but never seen": land.loaded - landWaits.length,
    "land downloaded, KB": Math.round(land.bytes / 1_024),
    "wait for callsigns, ms": (await waits("wait for callsigns")).map(Math.round).join(", "),
    "GPU time per frame, 95% ms": percentile(gpu, 0.95).toFixed(1),
    "longest block, ms": longest(blocks),
  });
  await browser.close();
  expect.soft(percentile(gpu, 0.95)).toBeLessThanOrEqual(TARGETS.frameMs);
  expect.soft(longest(blocks)).toBeLessThanOrEqual(TARGETS.blockMs);
});
