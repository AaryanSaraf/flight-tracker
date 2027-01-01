import { encodeSnapshot, type SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, type Page, test } from "@playwright/test";

const AIRCRAFT = 10_000;
const TARGETS = { frameMs: 16.7, blockMs: 50, downloadKB: 600 };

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

/** Answers like the API, with a new version every `updateSeconds` until told to stop. */
async function invent(page: Page, updateSeconds: number) {
  const aircraft = traffic();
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
    };
    Object.assign(window, { counts });
    window.addEventListener("pointerup", () => {
      counts.releasedAt = performance.now();
    });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) counts.blocks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });

    let drewThisFrame = false;
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ] as const) {
      const original = WebGL2RenderingContext.prototype[name] as (...args: number[]) => void;
      WebGL2RenderingContext.prototype[name] = function (this: WebGL2RenderingContext, ...args: number[]) {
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
};
const read = (page: Page) => page.evaluate(() => (window as unknown as { counts: Counts }).counts);
const reset = (page: Page) =>
  page.evaluate(() => {
    const { counts } = window as unknown as { counts: Counts };
    counts.blocks.length = 0;
    counts.frames.length = 0;
    counts.drawn = 0;
    counts.draws = 0;
  });

/** The middle of an uneven number of values. */
const median = (values: number[]) => percentile(values, 0.5);
const percentile = (values: number[], share: number) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;
const longest = (values: number[]) => Math.round(Math.max(0, ...values));

async function drag(page: Page, seconds: number) {
  const until = Date.now() + seconds * 1_000;
  await page.mouse.move(720, 480);
  await page.mouse.down();
  for (let step = 0; Date.now() < until; step++) {
    await page.mouse.move(720 + 250 * Math.sin(step / 25), 480 + 60 * Math.sin(step / 40));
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
    "draw calls per frame": Math.round(dragging.draws / Math.max(1, dragging.drawn)),
    "frames drawn per second, left alone": still.drawn / 4,
  });

  expect.soft(gpu, "a real GPU, or the numbers mean nothing").not.toMatch(/SwiftShader|llvmpipe/i);
  expect.soft(frameMs).toBeLessThanOrEqual(TARGETS.frameMs);
  expect.soft(longest(dragging.blocks)).toBeLessThanOrEqual(TARGETS.blockMs);
});
