import { expect, test } from "vitest";
import { createAdsbLol } from "../src/data/providers/adsblol.ts";
import { fakeFetch, recorded } from "./support/fake-fetch.ts";

const never = new AbortController().signal;

test("turns a real response into aircraft", async () => {
  const internet = fakeFetch(recorded("adsblol-point.json", { "x-ratelimit-remaining": "498" }));
  const provider = createAdsbLol({
    latitude: 46,
    longitude: 7,
    radiusNauticalMiles: 60,
    fetch: internet.fetch,
  });
  const { observedAt, aircraft, creditsLeft } = await provider.fetchPositions(never);

  expect(internet.calls[0]?.url).toBe("https://api.adsb.lol/v2/lat/46/lon/7/dist/60");
  expect({ observedAt, creditsLeft }).toEqual({ observedAt: 1_798_793_926, creditsLeft: 498 });
  expect(aircraft).toHaveLength(6);
  expect(aircraft.find((one) => one.icao24 === "4cadb9")).toEqual({
    icao24: "4cadb9",
    callsign: "RYR92CD",
    latitude: 45.810987,
    longitude: 5.749077,
    altitudeFeet: 38_000,
    headingDegrees: 52.98,
    groundSpeedKnots: 468.4,
    climbFeetPerMinute: 0,
    positionAgeSeconds: 0.51,
    onGround: false,
  });
  // On the ground, with no callsign and no track.
  expect(aircraft.find((one) => one.icao24 === "8963ce")).toMatchObject({
    callsign: "",
    altitudeFeet: null,
    onGround: true,
  });
});

test("leaves out addresses a ground station made up", async () => {
  const entry = { hex: "~29a1f0", lat: 50, lon: 8, alt_baro: 3_000 };
  const internet = fakeFetch(
    Response.json({ now: 1_798_793_926_500, ac: [entry, { ...entry, hex: "3c6444" }] }),
  );
  const { aircraft } = await createAdsbLol({ fetch: internet.fetch }).fetchPositions(never);
  expect(aircraft.map((one) => one.icao24)).toEqual(["3c6444"]);
});

test.each([[[]], [[{ hex: "3c6444", latitude: 50 }]]])(
  "treats %j as a failure, not as an empty sky",
  async (ac) => {
    const internet = fakeFetch(Response.json({ now: 1_798_793_926_500, ac }));
    await expect(createAdsbLol({ fetch: internet.fetch }).fetchPositions(never)).rejects.toThrow(
      /no usable aircraft/,
    );
  },
);

test("says how long to wait when the requests are used up", async () => {
  const internet = fakeFetch(new Response("", { status: 429, headers: { "x-ratelimit-reset": "54074" } }));
  await expect(createAdsbLol({ fetch: internet.fetch }).fetchPositions(never)).rejects.toMatchObject({
    name: "RateLimitedError",
    retryAfterSeconds: 54_074,
  });
});
