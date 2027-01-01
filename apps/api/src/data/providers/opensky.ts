import { z } from "zod";
import {
  type PositionProvider,
  type Positions,
  RateLimitedError,
  type ReportedAircraft,
} from "../position-provider.ts";
import { numberHeader } from "./number-header.ts";

const TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";

/** Tokens last 30 minutes. Renewing early means one never expires on the way. */
const RENEW_SECONDS_EARLY = 60;
const SIGN_IN_TIMEOUT = 10_000;
/** Only used if OpenSky refuses us without saying for how long. */
const DEFAULT_RETRY_SECONDS = 600;

const FEET_PER_METRE = 3.28084;
const KNOTS_PER_METRE_PER_SECOND = 1.943844;

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

/** OpenSky sends each aircraft as an unnamed list. These are the places we read, as its documentation names them. */
const rowSchema = z
  .tuple([
    z.string().regex(/^[0-9a-f]{6}$/i), // icao24
    z.string().nullable(), // callsign
    z.unknown(), // origin_country
    z.number().nullable(), // time_position
    z.unknown(), // last_contact
    z.number().min(-180).max(180), // longitude
    z.number().min(-90).max(90), // latitude
    z.number().nullable(), // baro_altitude
    z.boolean(), // on_ground
    z.number().nullable(), // velocity
    z.number().nullable(), // true_track
    z.number().nullable(), // vertical_rate
  ])
  .rest(z.unknown());

const responseSchema = z.object({
  time: z.number().int().positive(),
  states: z.array(z.unknown()).nullable(),
});

function toAircraft(row: unknown, observedAt: number): ReportedAircraft | undefined {
  const parsed = rowSchema.safeParse(row);
  if (!parsed.success) return undefined; // most often an aircraft without a position
  const [icao24, callsign, , positionAt, , longitude, latitude, altitude, onGround, speed, track, climb] =
    parsed.data;
  return {
    icao24: icao24.toLowerCase(),
    callsign: callsign?.trim() ?? "",
    latitude,
    longitude,
    altitudeFeet: altitude === null ? null : altitude * FEET_PER_METRE,
    headingDegrees: (track ?? 0) % 360,
    groundSpeedKnots: (speed ?? 0) * KNOTS_PER_METRE_PER_SECOND,
    climbFeetPerMinute: (climb ?? 0) * FEET_PER_METRE * 60,
    positionAgeSeconds: positionAt === null ? 0 : Math.max(0, observedAt - positionAt),
    onGround,
  };
}

function readPositions(body: unknown, creditsLeft: number | null): Positions {
  const { time, states } = responseSchema.parse(body);
  const aircraft = (states ?? []).flatMap((row) => toAircraft(row, time) ?? []);
  // The sky is never empty. Without this, an outage or a changed format would clear everyone's globe.
  if (aircraft.length === 0) throw new Error("OpenSky sent no usable aircraft");
  return { observedAt: time, aircraft, creditsLeft };
}

export function createOpenSky(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}): PositionProvider {
  const request = options.fetch ?? fetch;
  let signIn: Promise<string> | undefined;
  let renewAt = 0;

  async function requestToken(): Promise<string> {
    const response = await request(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: options.clientId,
        client_secret: options.clientSecret,
      }),
      signal: AbortSignal.timeout(SIGN_IN_TIMEOUT),
    });
    // Only the status: the response could repeat what we sent.
    if (!response.ok) throw new Error(`OpenSky refused to sign us in, with status ${response.status}`);
    const token = tokenSchema.parse(await response.json());
    renewAt = Date.now() + (token.expires_in - RENEW_SECONDS_EARLY) * 1_000;
    return token.access_token;
  }

  /** Everyone who asks while a sign-in is under way shares it. */
  function token(): Promise<string> {
    if (!signIn || Date.now() >= renewAt) {
      renewAt = Number.POSITIVE_INFINITY;
      const attempt = requestToken();
      signIn = attempt;
      attempt.catch(() => {
        if (signIn === attempt) signIn = undefined;
      });
    }
    return signIn;
  }

  async function fetchStates(signal: AbortSignal): Promise<Response> {
    return request(STATES_URL, { headers: { authorization: `Bearer ${await token()}` }, signal });
  }

  return {
    name: "opensky",
    // https://openskynetwork.github.io/opensky-api/rest.html: a standard account, asking for the whole world.
    allowance: { creditsPerDay: 4_000, creditsPerPoll: 4, reservedCredits: 400, minSeconds: 5 },

    async fetchPositions(signal) {
      let response = await fetchStates(signal);
      if (response.status === 401) {
        signIn = undefined;
        response = await fetchStates(signal);
      }
      if (response.status === 429) {
        throw new RateLimitedError(
          numberHeader(response, "x-rate-limit-retry-after-seconds") ?? DEFAULT_RETRY_SECONDS,
        );
      }
      if (!response.ok) throw new Error(`OpenSky answered with status ${response.status}`);
      return readPositions(await response.json(), numberHeader(response, "x-rate-limit-remaining"));
    },
  };
}
