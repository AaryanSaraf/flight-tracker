import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RateLimitedError } from "../src/data/position-provider.ts";
import { createOpenSky } from "../src/data/providers/opensky.ts";
import { fakeFetch, recorded } from "./support/fake-fetch.ts";

const signedIn = (token = "token-1") => Response.json({ access_token: token, expires_in: 1_800 });
const states = () => recorded("opensky-states.json", { "x-rate-limit-remaining": "3996" });
const never = new AbortController().signal;

function openSky(...answers: (Response | Error)[]) {
  const internet = fakeFetch(...answers);
  const provider = createOpenSky({ clientId: "me", clientSecret: "s3cret", fetch: internet.fetch });
  return { provider, calls: internet.calls };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("turns a real response into aircraft in our units", async () => {
  const { provider } = openSky(signedIn(), states());
  const { observedAt, aircraft, creditsLeft } = await provider.fetchPositions(never);
  expect({ observedAt, creditsLeft }).toEqual({ observedAt: 1_798_793_982, creditsLeft: 3_996 });

  const find = (icao24: string) => aircraft.find((one) => one.icao24 === icao24);
  const emirates = find("8960f8");
  expect(emirates).toMatchObject({
    callsign: "UAE72V",
    latitude: 40.085,
    longitude: 23.875,
    headingDegrees: 304.61,
    positionAgeSeconds: 1,
    onGround: false,
  });
  expect(emirates?.altitudeFeet).toBeCloseTo(38_000, 0); // 11,582.4 m
  expect(emirates?.groundSpeedKnots).toBeCloseTo(450.8, 1); // 231.89 m/s
  expect(emirates?.climbFeetPerMinute).toBeCloseTo(128, 0); // 0.65 m/s

  expect(find("8a02d3"), "has no position").toBeUndefined();
  expect(find("8a02ea")?.callsign, "sends a blank callsign").toBe("");
  expect(find("76cd05")?.altitudeFeet, "sends no altitude").toBeNull();
  expect(find("885222")?.altitudeFeet, "is below sea level").toBeCloseTo(-275, 0);
  expect(find("7cb065")?.climbFeetPerMinute, "sends no climb rate").toBe(0);
  expect(aircraft).toHaveLength(11);
});

test("signs in once and reuses the token until just before it expires", async () => {
  const { provider, calls } = openSky(signedIn("token-1"), states(), states(), signedIn("token-2"), states());
  await provider.fetchPositions(never);
  vi.advanceTimersByTime(28 * 60_000);
  await provider.fetchPositions(never);
  vi.advanceTimersByTime(60_000);
  await provider.fetchPositions(never);

  const sent = calls.map(({ init }) => new Headers(init?.headers).get("authorization") ?? "sign-in");
  expect(sent).toEqual(["sign-in", "Bearer token-1", "Bearer token-1", "sign-in", "Bearer token-2"]);
});

test("callers share one sign-in", async () => {
  const { provider, calls } = openSky(signedIn(), states(), states());
  await Promise.all([provider.fetchPositions(never), provider.fetchPositions(never)]);
  expect(calls.filter(({ url }) => url.includes("token"))).toHaveLength(1);
});

test("signs in again when a token is refused early, but only once", async () => {
  const refused = () => new Response("", { status: 401 });
  const recovers = openSky(signedIn("token-1"), refused(), signedIn("token-2"), states());
  await expect(recovers.provider.fetchPositions(never)).resolves.toBeDefined();

  const hopeless = openSky(signedIn("token-1"), refused(), signedIn("token-2"), refused());
  await expect(hopeless.provider.fetchPositions(never)).rejects.toThrow(/401/);
});

test("a failed sign-in is tried again next time, and never reveals the secret", async () => {
  const { provider } = openSky(new Response("s3cret is wrong", { status: 400 }), signedIn(), states());
  const failure = await provider.fetchPositions(never).catch((error: unknown) => error);
  expect(String(failure)).toMatch(/status 400/);
  expect(String(failure)).not.toContain("s3cret");
  await expect(provider.fetchPositions(never)).resolves.toBeDefined();
});

test("says how long to wait when the credits are used up", async () => {
  const headers = { "x-rate-limit-retry-after-seconds": "4321" };
  const { provider } = openSky(signedIn(), new Response("", { status: 429, headers }));
  const failure = await provider.fetchPositions(never).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(RateLimitedError);
  expect(failure).toMatchObject({ retryAfterSeconds: 4_321 });
});

test.each([
  ["no aircraft", { time: 1_798_793_982, states: null }],
  ["only aircraft it can't read", { time: 1_798_793_982, states: [["changed", "format"]] }],
  ["something else entirely", { message: "maintenance" }],
])("treats %s as a failure, not as an empty sky", async (_name, body) => {
  const { provider } = openSky(signedIn(), Response.json(body));
  await expect(provider.fetchPositions(never)).rejects.toThrow();
});
