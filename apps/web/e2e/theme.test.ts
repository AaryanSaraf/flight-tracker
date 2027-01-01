import { expect, type Page, test } from "@playwright/test";
import { serve } from "./support.ts";

const LIGHT = "rgb(246, 244, 239)";
const DARK = "rgb(8, 11, 11)";
const expectPage = (page: Page, colour: string) =>
  expect(page.locator("body")).toHaveCSS("background-color", colour);
const button = (page: Page, theme: string) => page.getByRole("button", { name: `Use ${theme} theme` });

test("follows the device, until the visitor chooses a theme here", async ({ page }) => {
  await serve(page, 0, { aircraft: [{}] });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expectPage(page, LIGHT);
  await page.emulateMedia({ colorScheme: "dark" });
  await expectPage(page, DARK);

  await button(page, "light").click();
  await expectPage(page, LIGHT);
  await page.reload();
  await expectPage(page, LIGHT);

  // The same as the device again, so from here on the device decides.
  await button(page, "dark").click();
  await expectPage(page, DARK);
  await page.emulateMedia({ colorScheme: "light" });
  await expectPage(page, LIGHT);
});

test("a stored choice is there before the page is first drawn", async ({ page }) => {
  await serve(page, 0, { aircraft: [{}] });
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  // Without its scripts from files, only the one inside the page can have done it.
  await page.route("**/*.js", (route) => route.abort());
  await page.goto("/");
  await expectPage(page, DARK);
});
