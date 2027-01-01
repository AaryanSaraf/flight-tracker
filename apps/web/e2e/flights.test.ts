import { type Airport, aircraftAt, readSnapshot } from "@flight-tracker/contracts";
import { expect, type Page, test } from "@playwright/test";
import { PerspectiveCamera, Vector3 } from "three";
import { frameFlight } from "../lib/frame-flight.ts";
import { pointAt } from "../lib/great-circle.ts";
import { findAircraft, type Sky, serve, zoomIn } from "./support.ts";

test.use({ contextOptions: { reducedMotion: "reduce" } });

/** The middle of the opening view, at 0° east. */
const MIDDLE = (Math.atan2(140, 225) * 180) / Math.PI;
const airport = (iata: string, city: string, latitude: number, longitude: number): Airport => ({
  iata,
  icao: `X${iata}`,
  name: `${city} Airport`,
  city,
  latitude,
  longitude,
});

const SKY: Sky = {
  aircraft: [
    { icao24: "000001", callsign: "UAE412", latitude: MIDDLE, groundSpeedKnots: 400 },
    { icao24: "000002", callsign: "VLG400A", latitude: MIDDLE, longitude: 12 },
    { icao24: "000003", callsign: "N123AB", latitude: MIDDLE, longitude: -12 },
  ],
  flights: {
    airlines: [
      { icao: "UAE", iata: "EK", name: "Emirates" },
      { icao: "VLG", iata: "VY", name: "Vueling Airlines" },
    ],
    airports: [airport("AAA", "Southtown", 10, 0), airport("BBB", "Northtown", 55, 0)],
    from: [0, 1, -1],
    to: [1, 0, -1],
  },
  details: { registration: "A6-ECG", type: "BOEING 777-300ER", path: [[20, 0]] },
};

const card = (page: Page, title: string) => page.getByRole("region", { name: `Flight ${title}` });
const searchBox = (page: Page) => page.getByRole("combobox", { name: "Search" });

async function open(page: Page, path = "/", sky = SKY) {
  await serve(page, 0, sky);
  await page.goto(path);
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
}

/** The middle of the globe on the page. */
async function middleOf(page: Page) {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("There is no globe");
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
}

test("a click on an aircraft opens its card, and a drag that ends on one doesn't", async ({ page }) => {
  await open(page);
  const [x, y] = await middleOf(page);
  await page.mouse.move(x, y + 200);
  await page.mouse.down();
  await page.mouse.move(x, y + 190);
  await page.mouse.move(x, y + 200);
  await page.mouse.move(x, y);
  await page.mouse.up();
  await expect(page.getByRole("region", { name: /^Flight / })).toHaveCount(0);

  await page.reload();
  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  await page.mouse.click(x, y);
  const flight = card(page, "EK412");
  await expect(flight).toContainText("Emirates");
  await expect(flight).toContainText("Southtown");
  await expect(flight).toContainText("Northtown");
  await expect(flight).toContainText(/About \d+ h \d+ min left/);
  await expect(flight).toContainText("35,000 ft");
  await expect(flight).toContainText("Boeing 777-300ER");
  await expect(flight).toContainText("A6-ECG");

  await flight.getByRole("button", { name: "Close" }).click();
  await expect(flight).toHaveCount(0);
});

test("the others step back for a chosen flight, and a click on the ocean lets go of it", async ({ page }) => {
  // One without a route or a path, so that the aircraft are all there is to count.
  await open(page, "/", { aircraft: SKY.aircraft, flights: SKY.flights ?? {} });
  const all = (await findAircraft(page)).count;
  await page.getByRole("button", { name: /N123AB/ }).click();
  await expect(card(page, "N123AB")).toBeVisible();
  const [x, y] = await middleOf(page);
  // It is in the middle and close now, so the other two are to its right.
  await expect.poll(async () => Math.abs((await findAircraft(page)).right)).toBeLessThan(2);

  await page.mouse.click(x - 200, y);
  await expect(page.getByRole("region", { name: /^Flight / })).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async () => (await findAircraft(page)).right, "all three again").toBeGreaterThan(20);
  expect(Math.abs((await findAircraft(page)).count / all - 1), "from as far away as before").toBeLessThan(
    0.1,
  );
});

test("everything works with the keyboard alone, and typing sends no requests", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Use dark theme" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(searchBox(page)).toBeFocused();

  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.keyboard.type("EK4", { delay: 30 });
  await expect(page.getByRole("option")).toHaveText([/EK412.*AAA to BBB/]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.type("north");
  await expect(page.getByRole("option")).toHaveText([/BBB.*2 aircraft/]);
  expect(asked).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Northtown Airport" })).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(2);

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show all aircraft again" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "From" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "From" })).toBeChecked();
  await expect(page.getByRole("listitem")).toHaveText([/VLG400A/]);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(card(page, "VLG400A")).toBeVisible();
});

test("a flight with an unknown route says so", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /N123AB/ }).click();
  await expect(card(page, "N123AB")).toContainText("Its route isn’t known.");
  await expect(card(page, "N123AB").getByRole("progressbar")).toHaveCount(0);
});

test("choosing an airline fades all others, until the search is cleared", async ({ page }) => {
  await open(page);
  const all = (await findAircraft(page)).count;
  await searchBox(page).fill("vueling");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await findAircraft(page)).count).toBeLessThan(all * 0.6);
  expect((await findAircraft(page)).count).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Show all aircraft again" }).click();
  await expect.poll(async () => (await findAircraft(page)).count).toBe(all);
});

test("an aircraft that is no longer there says so", async ({ page }) => {
  await open(page, "/?aircraft=ffffff");
  await expect(card(page, "FFFFFF")).toContainText("no longer in the picture");
});

/**
 * How much red or blue there is in each pixel, from 0 to 255, going up from the middle of the globe and a
 * little to both sides. The route is yellow, so it has hardly any blue.
 */
async function lightAbove(page: Page, from: number, to: number, across = 0, colour: "red" | "blue" = "red") {
  const [x, y] = await middleOf(page);
  const clip = { x: Math.round(x + across) - 2, y: Math.round(y) - to, width: 4, height: to - from };
  const png = (await page.screenshot({ clip })).toString("base64");
  const read = async ([data = "", channel = 0]: [string, number]) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    context?.drawImage(image, 0, 0);
    const pixels = context?.getImageData(0, 0, image.width, image.height).data ?? [];
    return Array.from({ length: image.height }, (_, row) =>
      Math.max(
        ...Array.from({ length: image.width }, (_, i) => pixels[4 * (row * image.width + i) + channel] ?? 0),
      ),
    );
  };
  return page.evaluate(read, [png, colour === "red" ? 0 : 2] as [string, number]);
}

test.describe("with a stopover, in the middle of the Atlantic", () => {
  // Nothing else is drawn on the ocean. The flight goes north, which is straight up on the screen.
  const west = -35;
  const [south, north, beyond] = [
    airport("AAA", "Southtown", 10, west),
    airport("BBB", "Northtown", 55, west),
    airport("CCC", "Westtown", MIDDLE, west - 25),
  ];
  const sky = (stops: Airport[]): Sky => ({
    aircraft: [{ icao24: "000001", callsign: "UAE412", latitude: MIDDLE, longitude: west }],
    flights: { airports: [south, north], from: [0], to: [1] },
    details: { stops },
  });
  /** Pixels from the middle of the globe to the third airport, once the camera has found the route. */
  const toTheThird = async (page: Page) => {
    const { width, height } = (await page.locator("canvas").boundingBox()) ?? { width: 0, height: 0 };
    const here = pointAt({ latitude: MIDDLE, longitude: west });
    const view = { fovDegrees: 50, aspect: width / height };
    const { above, distance } = frameFlight(here, [pointAt(south), pointAt(north)], view);
    const camera = new PerspectiveCamera(view.fovDegrees, view.aspect, 0.01, 10);
    camera.position.set(...above).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const place = new Vector3(...pointAt(beyond)).multiplyScalar(1.004).project(camera);
    return { across: (place.x * width) / 2, up: (place.y * height) / 2 };
  };
  const openFlight = async (page: Page, stops: Airport[]) => {
    await serve(page, 0, sky(stops));
    await page.goto("/?aircraft=000001");
    await expect(card(page, "UAE412")).toContainText("Northtown");
    // Until the globe is there, the light page would count as light pixels.
    await expect.poll(async () => (await findAircraft(page)).earth).toBeGreaterThan(100_000);
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  };

  test("the route is solid behind the aircraft and dashed ahead of it, close up too", async ({ page }) => {
    await openFlight(page, [south, north]);
    const dashes = async () => {
      const light = await lightAbove(page, 35, 155);
      return light.filter((one, i) => one > 120 && (light[i - 1] ?? 0) <= 120).length;
    };
    // One every 20 to 40 pixels.
    const expectDashes = async () => {
      await expect.poll(dashes).toBeGreaterThanOrEqual(3);
      expect(await dashes()).toBeLessThanOrEqual(7);
      expect(Math.min(...(await lightAbove(page, -200, -100)))).toBeGreaterThan(120);
    };
    await expectDashes();
    await zoomIn(page);
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(100);
    await expectDashes();
  });

  test.describe("for those who don't mind motion", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });
    test("a light runs to the destination, again and again", async ({ page }) => {
      await page.clock.install();
      await serve(page, 0, sky([south, north]));
      await page.goto("/");
      await page.getByRole("listitem").getByRole("button").click();
      await expect(card(page, "UAE412")).toBeVisible();
      // From here time only moves with us. A slow computer draws so rarely that it would miss the light.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 2_000));
      // White has blue in it, and the route hasn't.
      const isLit = async () => {
        await page.clock.fastForward(250);
        return Math.max(...(await lightAbove(page, 60, 160, 0, "blue"))) > 180;
      };
      for (const lit of [true, false, true]) await expect.poll(isLit, { intervals: [0] }).toBe(lit);
    });
  });

  test("the card names it, and the globe shows it", async ({ page }) => {
    await openFlight(page, [south, north, beyond]);
    await expect(card(page, "UAE412")).toContainText("Continues to Westtown (CCC)");
    await expect(card(page, "UAE412")).not.toContainText("Came from");
    await expect.poll(async () => Math.max(...(await markOf(page)))).toBeGreaterThan(200);
  });

  test("without one, nothing is added", async ({ page }) => {
    await openFlight(page, [south, north]);
    await expect.poll(async () => Math.max(...(await lightAbove(page, 35, 125)))).toBeGreaterThan(120);
    await expect(card(page, "UAE412")).not.toContainText(/Continues|Came from/);
    expect(Math.max(...(await markOf(page)))).toBeLessThan(100);
  });

  /** The pixels where the third airport is. */
  async function markOf(page: Page) {
    const { across, up } = await toTheThird(page);
    return lightAbove(page, Math.round(up) - 20, Math.round(up) + 20, across);
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the code of an airport at the very bottom is still in view", async ({ page }) => {
    // Too long to see at once, and all of it over the Atlantic. South is straight down on the screen.
    const [north, south] = [airport("AAA", "Northtown", 47, -35), airport("WWW", "Southtown", -28, -35)];
    await serve(page, 0, {
      aircraft: [{ icao24: "000001", callsign: "UAE412", latitude: 30, longitude: -35 }],
      flights: { airports: [north, south], from: [0], to: [1] },
    });
    await page.goto("/?aircraft=000001");
    await expect(card(page, "UAE412")).toContainText("Southtown");
    await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
    const { height } = (await page.locator("canvas").boundingBox()) ?? { height: 0 };
    // The dot is in the lowest 20 pixels, and nothing but its code is beside it, on one side or the other.
    const bottom = -Math.floor(height / 2);
    const brightest = async (...across: number[]) => {
      const columns = await Promise.all(across.map((one) => lightAbove(page, bottom, bottom + 20, one)));
      return Math.max(...columns.flat());
    };
    await expect.poll(() => brightest(0)).toBeGreaterThan(200);
    await expect.poll(() => brightest(-34, -30, -26, 26, 30, 34)).toBeGreaterThan(200);
  });
});

test("aircraft on the ground are left out", async ({ page }) => {
  // From the real API, whose invented aircraft have these 5,000 addresses. Some are always at an airport.
  const world = page.waitForResponse("**/api/v1/snapshots/*/world");
  await page.goto("/");
  const snapshot = readSnapshot(Uint8Array.from(await (await world).body()).buffer);
  const shown = Array.from({ length: snapshot.count }, (_, i) => aircraftAt(snapshot, i));
  expect(shown.filter(({ onGround }) => onGround)).toEqual([]);
  const addresses = new Set(shown.map(({ icao24 }) => icao24));
  const landed = Array.from({ length: 5_000 }, (_, i) => (0x100000 + i).toString(16)).find(
    (icao24) => !addresses.has(icao24),
  );
  await expect(page.getByText(`${shown.length.toLocaleString("en")} simulated aircraft`)).toBeVisible();

  await page.goto(`/?aircraft=${landed}`);
  await expect(page.getByRole("region", { name: /^Flight / })).toContainText("It may have landed");
});

test("when nothing matches, the box says what else to try", async ({ page }) => {
  await open(page);
  await searchBox(page).fill("zzz");
  await expect(page.getByText("try the airline or an airport")).toBeVisible();
});

test("a link to an aircraft opens its card, and turns the globe to it", async ({ page }) => {
  await open(page, "/?aircraft=000003");
  await expect(card(page, "N123AB")).toBeVisible();
  const [x, y] = await middleOf(page);
  await card(page, "N123AB").getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.mouse.click(x, y);
  await expect(card(page, "N123AB"), "it is in the middle now").toBeVisible();
  await expect(page).toHaveURL(/aircraft=000003/);
});

test("without the list of flights, the globe works and the search says what is wrong", async ({ page }) => {
  await serve(page, 0, SKY);
  await page.route("**/api/v1/snapshots/*/flights", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  await searchBox(page).fill("EK4");
  await expect(page.getByText("Search is unavailable right now")).toBeVisible();
});
