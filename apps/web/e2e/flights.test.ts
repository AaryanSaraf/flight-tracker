import type { Airport } from "@flight-tracker/contracts";
import { expect, type Page, test } from "@playwright/test";
import { findAircraft, type Sky, serve } from "./support.ts";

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

async function open(page: Page, path = "/") {
  await serve(page, 0, SKY);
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

test("everything works with the keyboard alone, and typing sends no requests", async ({ page }) => {
  await open(page);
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

test("when nothing matches, the box says what else to try", async ({ page }) => {
  await open(page);
  await searchBox(page).fill("zzz");
  await expect(page.getByText("try the airline or an airport")).toBeVisible();
});

test("a link to an aircraft opens its card, and turns the globe to it", async ({ page }) => {
  await open(page, "/?aircraft=000002");
  await expect(card(page, "VLG400A")).toBeVisible();
  const [x, y] = await middleOf(page);
  await card(page, "VLG400A").getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.mouse.click(x, y);
  await expect(card(page, "VLG400A"), "it is in the middle now").toBeVisible();
  await expect(page).toHaveURL(/aircraft=000002/);
});

test("without the list of flights, the globe works and the search says what is wrong", async ({ page }) => {
  await serve(page, 0, SKY);
  await page.route("**/api/v1/snapshots/*/flights", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  await searchBox(page).fill("EK4");
  await expect(page.getByText("Search is unavailable right now")).toBeVisible();
});
