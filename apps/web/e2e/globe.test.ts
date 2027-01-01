import { encodeSnapshot, type SnapshotAircraft } from "@flight-tracker/contracts";
import { expect, type Page, test } from "@playwright/test";

/**
 * Finds the aircraft-coloured pixels: how many, and where their middle is from the middle of the canvas.
 * Also counts the dark pixels, which are the Earth.
 */
async function findAircraft(page: Page) {
  // Linux smooths text with coloured edges, some of them orange, so the control over the globe is covered.
  const control = page.getByText("Spin", { exact: true }).locator("..");
  const shot = await page.locator("canvas").screenshot({ mask: [control], maskColor: "white" });
  const png = shot.toString("base64");
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    context?.drawImage(image, 0, 0);
    const pixels = context?.getImageData(0, 0, image.width, image.height).data ?? [];
    let [weight, x, y, count, earth] = [0, 0, 0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      if ((pixels[i] ?? 255) < 100) earth++;
      // Aircraft are the only orange thing. Their edges are mixed with the ocean, so they count for less.
      const orange = (pixels[i] ?? 0) - (pixels[i + 2] ?? 0);
      if (orange < 20) continue;
      count++;
      weight += orange;
      x += orange * ((i / 4) % image.width);
      y += orange * Math.floor(i / 4 / image.width);
    }
    return {
      count,
      earth,
      right: x / weight - (image.width - 1) / 2,
      down: y / weight - (image.height - 1) / 2,
    };
  }, png);
}

/** Answers instead of the API, with a picture taken `age` seconds ago that never changes. */
async function serve(page: Page, age: number, aircraft: Partial<SnapshotAircraft>) {
  const observedAt = Math.floor(Date.now() / 1_000) - age;
  const one = {
    icao24: "abc123",
    latitude: 0,
    longitude: 0,
    altitudeFeet: 35_000,
    headingDegrees: 0,
    groundSpeedKnots: 0,
    climbFeetPerMinute: 0,
    positionAgeSeconds: 0,
    onGround: false,
    ...aircraft,
  };
  await page.route("**/api/v1/live", (route) =>
    route.fulfill({
      headers: { date: new Date().toUTCString() },
      json: { version: observedAt, observedAt, nextUpdateAt: observedAt + 3_600, source: "simulated" },
    }),
  );
  await page.route("**/api/v1/snapshots/*/world", (route) =>
    route.fulfill({
      contentType: "application/octet-stream",
      body: Buffer.from(encodeSnapshot(observedAt, [one])),
    }),
  );
}

test.describe("with one aircraft, and the globe still", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  // The opening view looks straight down at 0° east and this latitude.
  const latitude = (Math.atan2(140, 225) * 180) / Math.PI;
  // 1,000 knots for 240 seconds is 123 km, or 1.94 of the scene's units. In a canvas 830 pixels high, each
  // is 830 / (2 × 165 × tan 25°) pixels at the middle of the globe.
  const moved = (height: number) => (1.94 * height) / (2 * 165 * Math.tan((25 * Math.PI) / 180));

  for (const [name, heading, direction] of [
    ["east", 90, { right: 1, down: 0 }],
    ["north", 0, { right: 0, down: -1 }],
  ] as const) {
    test(`the GPU moves an aircraft flying ${name} as far as it has flown`, async ({ page }) => {
      await serve(page, 240, { latitude, headingDegrees: heading, groundSpeedKnots: 1_000 });
      await page.goto("/");
      await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
      const { right, down } = await findAircraft(page);
      const distance = moved((await page.locator("canvas").boundingBox())?.height ?? 0);
      expect(distance).toBeGreaterThan(9);
      // The icon is heavier at the front, by a fraction of a pixel.
      expect(Math.abs(right - direction.right * distance)).toBeLessThan(1.5);
      expect(Math.abs(down - direction.down * distance)).toBeLessThan(1.5);
    });
  }

  test("an aircraft behind the Earth is not drawn", async ({ page }) => {
    await serve(page, 0, { latitude: -latitude, longitude: 180 });
    await page.goto("/");
    await expect(page.getByText("1 simulated aircraft")).toBeVisible();
    await expect.poll(async () => (await findAircraft(page)).earth).toBeGreaterThan(100_000);
    await page.waitForTimeout(1_000);
    expect((await findAircraft(page)).count).toBe(0);
  });

  test("the keyboard turns and zooms the globe", async ({ page }) => {
    await serve(page, 0, { latitude: 30 });
    await page.goto("/");
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
    const globe = page.getByRole("application", { name: /globe/i });
    await globe.focus();
    for (let i = 0; i < 3; i++) await globe.press("ArrowRight");
    await expect.poll(async () => (await findAircraft(page)).right).toBeLessThan(-55);

    const { count } = await findAircraft(page);
    for (let i = 0; i < 15; i++) await globe.press("+");
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(count * 2);
  });
});

test("the globe turns by itself, stops when touched, and turns again when asked to", async ({ page }) => {
  // One aircraft over the equator shows which way the globe is facing.
  await serve(page, 0, { latitude: 30, longitude: -10 });
  await page.goto("/");
  const aircraftAt = async () => (await findAircraft(page)).right;
  const movedIn = async (ms: number) => {
    const before = await aircraftAt();
    await page.waitForTimeout(ms);
    return (await aircraftAt()) - before;
  };

  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  // 2° a second at the normal speed, eastwards like the Earth.
  expect(await movedIn(2_000)).toBeGreaterThan(5);

  await page.locator("canvas").click({ position: { x: 300, y: 300 } });
  await page.waitForTimeout(500);
  expect(Math.abs(await movedIn(1_500))).toBeLessThan(0.5);

  await page.getByRole("radio", { name: "fast" }).click();
  expect(await movedIn(1_500)).toBeGreaterThan(5);
  await page.getByRole("radio", { name: "off" }).click();
  await page.waitForTimeout(200);
  expect(Math.abs(await movedIn(1_000))).toBeLessThan(0.5);
});

test("without WebGL, the rest of the page still works", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await serve(page, 0, {});
  await page.goto("/");
  await expect(page.getByText("The globe couldn’t load.")).toBeVisible();
  await expect(page.getByText("1 simulated aircraft")).toBeVisible();
});
