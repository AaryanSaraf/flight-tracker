import { expect, type Page, test } from "@playwright/test";
import { findAircraft, type Sky, serve } from "./support.ts";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const MIDDLE = (Math.atan2(140, 225) * 180) / Math.PI;
const place = (iata: string, latitude: number) => ({
  iata,
  icao: `X${iata}`,
  name: `${iata} Airport`,
  city: iata,
  latitude,
  longitude: 0,
});
const SKY: Sky = {
  aircraft: [{ callsign: "UAE412", latitude: MIDDLE, groundSpeedKnots: 400 }],
  flights: {
    airlines: [{ icao: "UAE", iata: "EK", name: "Emirates" }],
    airports: [place("AAA", 10), place("BBB", 55)],
    from: [0],
    to: [1],
  },
};
const HOUR = 3_600;

async function findFlight(page: Page) {
  await page.getByRole("combobox", { name: "Search" }).fill("EK412");
  await page.keyboard.press("Enter");
  const card = page.getByRole("region", { name: "Flight EK412" });
  await expect(card).toContainText("35,000 ft");
  return card;
}

test("an hour after the source went down, the page is still useful and says how old it is", async ({
  page,
}) => {
  await serve(page, HOUR, SKY);
  await page.goto("/");
  await expect(page.getByText("Updated 1 h ago")).toBeVisible();
  await expect(page.getByText("Waiting for newer positions")).toBeVisible();
  const card = await findFlight(page);
  // Old aircraft are too faint to be counted, except for the chosen one.
  await expect.poll(async () => (await findAircraft(page)).count).toBeGreaterThan(0);
  await expect(card).toContainText("Last seen 1 h ago");
  await expect(card, "an hour later, that would be wrong").not.toContainText("left");

  await serve(page, 0, SKY);
  await expect(page.getByText("Updated just now")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Waiting for newer positions")).toBeHidden();
  await expect(card).toContainText(/About \d+ h \d+ min left/);
  await expect(card).not.toContainText("Last seen");
});

test("our own server can go away and come back while the page is open", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByText("Can’t reach the flight data. Trying again…")).toBeVisible();

  await serve(page, HOUR, SKY);
  await expect(page.getByText("Updated 1 h ago")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("listitem")).toHaveCount(1);

  const refused: string[] = [];
  await page.route("**/api/**", (route) => {
    refused.push(route.request().url());
    return route.abort();
  });
  await expect.poll(() => refused.length, { timeout: 15_000 }).toBeGreaterThan(1);
  await findFlight(page);
  expect((await findAircraft(page)).count).toBeGreaterThan(0);

  await serve(page, 0, SKY);
  await expect(page.getByText("Updated just now")).toBeVisible({ timeout: 20_000 });
});
