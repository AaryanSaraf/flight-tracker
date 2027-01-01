import {
  type AircraftDetails,
  encodeCallsigns,
  encodeSnapshot,
  type FlightTable,
  type SnapshotAircraft,
} from "@flight-tracker/contracts";
import type { Page } from "@playwright/test";

/**
 * Finds the aircraft-coloured pixels: how many, and where their middle is from the middle of the canvas.
 * Also counts the dark pixels, which are the Earth, those of the land dots, and the white ones of letters
 * just to the right of the middle.
 */
export async function findAircraft(page: Page) {
  // Linux smooths text with coloured edges, some of them orange, so the control over the globe is covered.
  const control = page.getByText("Spin", { exact: true }).locator("..");
  const shot = await page.locator("canvas").screenshot({ mask: [control], maskColor: "white" });
  const png = shot.toString("base64");
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    context?.drawImage(image, 0, 0);
    const pixels = context?.getImageData(0, 0, image.width, image.height).data ?? [];
    let [weight, x, y, count, earth, land, letters] = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const [red, green, blue] = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
      if (red < 100) earth++;
      if (red > 110 && red < 200 && green > red) land++;
      const right = ((i / 4) % image.width) - image.width / 2;
      const down = Math.abs(Math.floor(i / 4 / image.width) - image.height / 2);
      if (Math.min(red, green, blue) > 200 && right > 0 && right < 100 && down < 12) letters++;
      // Aircraft are the only orange thing. Their edges are mixed with the ocean, so they count for less.
      const orange = red - blue;
      if (orange < 20) continue;
      count++;
      weight += orange;
      x += orange * ((i / 4) % image.width);
      y += orange * Math.floor(i / 4 / image.width);
    }
    return {
      count,
      earth,
      land,
      letters,
      right: x / weight - (image.width - 1) / 2,
      down: y / weight - (image.height - 1) / 2,
    };
  }, png);
}

const PARKED: SnapshotAircraft = {
  icao24: "abc123",
  latitude: 0,
  longitude: 0,
  altitudeFeet: 35_000,
  headingDegrees: 0,
  groundSpeedKnots: 0,
  climbFeetPerMinute: 0,
  positionAgeSeconds: 0,
  onGround: false,
};

export type Sky = {
  /** Ordered by address. */
  aircraft: (Partial<SnapshotAircraft> & { callsign?: string })[];
  flights?: Partial<FlightTable>;
  details?: Partial<AircraftDetails>;
};

/** Answers instead of the API, with a picture taken `age` seconds ago that never changes. */
export async function serve(page: Page, age: number, { aircraft, flights, details }: Sky) {
  const observedAt = Math.floor(Date.now() / 1_000) - age;
  const nobody = aircraft.map(() => -1);
  const bytes = (body: Uint8Array) => ({
    contentType: "application/octet-stream",
    body: Buffer.from(body),
  });
  await page.route("**/api/v1/live", (route) =>
    route.fulfill({
      json: {
        version: observedAt,
        observedAt,
        nextUpdateAt: observedAt + 3_600,
        answeredAt: Date.now() / 1_000,
        source: "simulated",
      },
    }),
  );
  await page.route("**/api/v1/snapshots/*/world", (route) =>
    route.fulfill(
      bytes(
        encodeSnapshot(
          observedAt,
          aircraft.map((one) => ({ ...PARKED, ...one })),
        ),
      ),
    ),
  );
  await page.route("**/api/v1/snapshots/*/callsigns", (route) =>
    route.fulfill(bytes(encodeCallsigns(aircraft.map(({ callsign = "TEST123" }) => callsign)))),
  );
  await page.route("**/api/v1/snapshots/*/flights", (route) =>
    route.fulfill({ json: { airlines: [], airports: [], from: nobody, to: nobody, ...flights } }),
  );
  await page.route("**/api/v1/aircraft/*", (route) =>
    details
      ? route.fulfill({ json: { registration: null, type: null, path: [], stops: [], ...details } })
      : route.fulfill({ status: 404, json: { message: "Nothing is known about this aircraft" } }),
  );
}

/** Holds back every answer to these requests until it is called. */
export async function hold(page: Page, url: string | RegExp) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    await released;
    // The page may have cancelled it in the meantime.
    await route.fallback().catch(() => {});
  });
  return release;
}

/** All the way, in one go. Key by key it takes a slow machine so long that the page sees many short zooms. */
export async function zoomIn(page: Page) {
  const globe = page.getByRole("application", { name: /globe/i });
  await globe.evaluate((element) => {
    for (let i = 0; i < 80; i++)
      element.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
  });
}
