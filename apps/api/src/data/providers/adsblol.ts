import { z } from "zod";
import { type PositionProvider, RateLimitedError, type ReportedAircraft } from "../position-provider.ts";
import { numberHeader } from "./number-header.ts";

/** Only used if adsb.lol refuses us without saying for how long. */
const DEFAULT_RETRY_SECONDS = 600;

const aircraftSchema = z.object({
  // A leading "~" marks an address made up by a ground station. It names no aircraft, so those are left out.
  hex: z.string().regex(/^[0-9a-f]{6}$/i),
  flight: z.string().optional(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  alt_baro: z.union([z.number(), z.literal("ground")]).optional(),
  gs: z.number().optional(),
  track: z.number().optional(),
  true_heading: z.number().optional(),
  baro_rate: z.number().optional(),
  geom_rate: z.number().optional(),
  seen_pos: z.number().optional(),
});

const responseSchema = z.object({ now: z.number().positive(), ac: z.array(z.unknown()) });

function toAircraft(entry: unknown): ReportedAircraft | undefined {
  const parsed = aircraftSchema.safeParse(entry);
  if (!parsed.success) return undefined;
  const one = parsed.data;
  return {
    icao24: one.hex.toLowerCase(),
    callsign: one.flight?.trim() ?? "",
    latitude: one.lat,
    longitude: one.lon,
    altitudeFeet: typeof one.alt_baro === "number" ? one.alt_baro : null,
    headingDegrees: (one.track ?? one.true_heading ?? 0) % 360,
    groundSpeedKnots: one.gs ?? 0,
    climbFeetPerMinute: one.baro_rate ?? one.geom_rate ?? 0,
    positionAgeSeconds: one.seen_pos ?? 0,
    onGround: one.alt_baro === "ground",
  };
}

/** One circle, not the world. Useful when OpenSky is down. The default is the busy sky around Frankfurt. */
export function createAdsbLol(
  options: { latitude?: number; longitude?: number; radiusNauticalMiles?: number; fetch?: typeof fetch } = {},
): PositionProvider {
  const { latitude = 50.03, longitude = 8.57, radiusNauticalMiles = 250 } = options;
  const request = options.fetch ?? fetch;
  const url = `https://api.adsb.lol/v2/lat/${latitude}/lon/${longitude}/dist/${radiusNauticalMiles}`;

  return {
    name: "adsblol",
    // 500 requests a day without a key, from the x-ratelimit-limit header.
    allowance: { creditsPerDay: 500, creditsPerPoll: 1, reservedCredits: 50, minSeconds: 5 },

    async fetchPositions(signal) {
      const response = await request(url, { signal });
      if (response.status === 429) {
        throw new RateLimitedError(
          numberHeader(response, "retry-after") ??
            numberHeader(response, "x-ratelimit-reset") ??
            DEFAULT_RETRY_SECONDS,
        );
      }
      if (!response.ok) throw new Error(`adsb.lol answered with status ${response.status}`);
      const { now, ac } = responseSchema.parse(await response.json());
      const aircraft = ac.flatMap((entry) => toAircraft(entry) ?? []);
      // As with OpenSky: an outage or a changed format must not clear everyone's globe.
      if (aircraft.length === 0) throw new Error("adsb.lol sent no usable aircraft");
      return {
        observedAt: Math.floor(now / 1_000),
        aircraft,
        creditsLeft: numberHeader(response, "x-ratelimit-remaining"),
      };
    },
  };
}
