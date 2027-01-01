import { expect, test } from "@playwright/test";

test("the page shows the API's aircraft on the globe", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  // A new database has no picture yet. Until the first one is ready the API answers 503, which Chrome logs.
  await expect.poll(async () => (await request.get("/api/v1/live")).status()).toBe(200);
  await page.goto("/");
  // The others of the 5,000 are on the ground.
  await expect(page.getByText(/^4,\d{3} simulated aircraft/)).toBeVisible();
  // Not "just now": the API starts with the picture it saved last time.
  await expect(page.getByText(/^Updated /)).toBeVisible();
  expect(await (await request.get("/api/v1/status")).json()).toMatchObject({ database: "up" });

  // The page background is pale, so dark pixels in the middle mean the Earth was really drawn.
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect
    .poll(async () => {
      const png = (await canvas.screenshot()).toString("base64");
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
        context?.drawImage(image, 0, 0);
        const size = 100;
        const pixels = context?.getImageData((image.width - size) / 2, (image.height - size) / 2, size, size);
        let dark = 0;
        for (let i = 0; i < (pixels?.data.length ?? 0); i += 4) if ((pixels?.data[i] ?? 255) < 100) dark++;
        return dark / size ** 2;
      }, png);
    }, "share of dark pixels at the centre of the canvas")
    .toBeGreaterThan(0.3);

  const { version } = await (await request.get("/api/v1/live")).json();
  const callsigns = await request.get(`/api/v1/snapshots/${version}/callsigns`);
  expect((await callsigns.body()).toString()).toMatch(/^([A-Z0-9 ]{8}){4000,4999}$/);

  expect(errors).toEqual([]);
});
