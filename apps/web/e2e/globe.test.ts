import { expect, type Page, test } from "@playwright/test";
import { findAircraft, hold, serve, zoomIn } from "./support.ts";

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
      await serve(page, 240, { aircraft: [{ latitude, headingDegrees: heading, groundSpeedKnots: 1_000 }] });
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
    await serve(page, 0, { aircraft: [{ latitude: -latitude, longitude: 180 }] });
    await page.goto("/");
    await expect(page.getByText("1 simulated aircraft")).toBeVisible();
    await expect.poll(async () => (await findAircraft(page)).earth).toBeGreaterThan(100_000);
    await page.waitForTimeout(1_000);
    expect((await findAircraft(page)).count).toBe(0);
  });

  test("the keyboard turns and zooms the globe", async ({ page }) => {
    await serve(page, 0, { aircraft: [{ latitude: 30 }] });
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

test.describe("looking closer", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  const middle = (Math.atan2(140, 225) * 180) / Math.PI;

  test("callsigns appear beside the aircraft, and never delay the aircraft themselves", async ({ page }) => {
    await serve(page, 0, { aircraft: [{ latitude: middle }] });
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/callsigns")) asked.push(request.url());
    });
    const showAircraft = await hold(page, "**/world");
    const release = await hold(page, "**/callsigns");
    await page.goto("/");
    await expect.poll(async () => (await findAircraft(page)).earth).toBeGreaterThan(100_000);
    expect(asked).toEqual([]);
    showAircraft();
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);

    await zoomIn(page);
    // The list and the labels ask for the same file, so outside this test the second is in the browser's cache.
    await expect.poll(() => asked.length).toBe(2);
    expect(new Set(asked).size).toBe(1);
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(100);
    expect((await findAircraft(page)).letters).toBe(0);
    release();
    await expect.poll(async () => (await findAircraft(page)).letters).toBeGreaterThan(50);
  });

  test("finer land appears where you look, and a fast spin cancels what it has passed", async ({ page }) => {
    await serve(page, 0, { aircraft: [{ latitude: -middle, longitude: 180 }] });
    const land = { asked: 0, cancelled: 0 };
    page.on("request", (request) => {
      if (request.url().includes("/land/")) land.asked++;
    });
    page.on("requestfailed", (request) => {
      if (request.url().includes("/land/")) land.cancelled++;
    });
    const release = await hold(page, "**/land/**");
    await page.goto("/");
    await expect.poll(async () => (await findAircraft(page)).earth).toBeGreaterThan(100_000);
    expect(land.asked).toBe(0);

    await zoomIn(page);
    await expect.poll(() => land.asked).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const { cancelled } = land;
    // From Algeria to the Red Sea.
    for (let i = 0; i < 2; i++) {
      await page.mouse.move(1_200, 480);
      await page.mouse.down();
      await page.mouse.move(200, 480, { steps: 10 });
      await page.mouse.up();
    }
    await expect.poll(() => land.cancelled).toBeGreaterThan(cancelled);

    await page.waitForTimeout(1_000);
    const before = (await findAircraft(page)).land;
    release();
    await expect.poll(async () => (await findAircraft(page)).land).toBeGreaterThan(before * 3);
  });
});

test.describe("the turning globe", () => {
  // Where the aircraft is shows which way the globe is facing.
  const west = { latitude: 30, longitude: -40 };
  const movedIn = async (page: Page, ms: number) => {
    const before = (await findAircraft(page)).right;
    await page.waitForTimeout(ms);
    return (await findAircraft(page)).right - before;
  };
  const speed = (page: Page, name: string) => page.getByRole("radio", { name });
  const open = async (page: Page) => {
    await serve(page, 0, { aircraft: [west] });
    await page.goto("/");
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  };

  test("turns by itself, stands still while held, and goes on when let go", async ({ page }) => {
    await open(page);
    // 4° a second at the normal speed, eastwards like the Earth.
    await expect(speed(page, "normal")).toBeChecked();
    expect(await movedIn(page, 1_500)).toBeGreaterThan(5);

    await page.mouse.move(600, 300);
    await page.mouse.down();
    await page.waitForTimeout(300);
    expect(Math.abs(await movedIn(page, 1_000))).toBeLessThan(0.5);
    await page.mouse.up();
    await page.waitForTimeout(1_500);
    expect(await movedIn(page, 1_000)).toBeGreaterThan(5);

    await speed(page, "off").click();
    await page.waitForTimeout(300);
    expect(Math.abs(await movedIn(page, 1_000))).toBeLessThan(0.5);
  });

  test("goes on while someone searches", async ({ page }) => {
    await open(page);
    await page.getByRole("combobox", { name: "Search" }).fill("TEST");
    await page.waitForTimeout(300);
    expect(await movedIn(page, 1_500)).toBeGreaterThan(5);
  });

  test("stops for a chosen flight, unless the visitor has picked a speed", async ({ page }) => {
    await open(page);
    const choose = () => page.getByRole("listitem").getByRole("button").click();
    const close = () => page.getByRole("button", { name: "Close" }).click();
    await choose();
    await expect(speed(page, "off")).toBeChecked();
    // Until the camera has arrived.
    await page.waitForTimeout(2_000);
    expect(Math.abs(await movedIn(page, 1_000))).toBeLessThan(0.5);
    await close();
    await expect(speed(page, "normal")).toBeChecked();
    await page.waitForTimeout(1_500);
    expect(await movedIn(page, 1_000)).toBeGreaterThan(5);

    await speed(page, "fast").click();
    await choose();
    await expect(speed(page, "fast")).toBeChecked();
    await close();
    await expect(speed(page, "fast")).toBeChecked();
  });
});

test("without WebGL, the rest of the page still works", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await serve(page, 0, { aircraft: [{}] });
  await page.goto("/");
  await expect(page.getByText("The globe couldn’t load.")).toBeVisible();
  await expect(page.getByText("1 simulated aircraft")).toBeVisible();
});
