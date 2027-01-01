import type { PositionProvider, ReportedAircraft } from "../position-provider.ts";

type Point = { latitude: number; longitude: number };

/** Real airports, so the traffic looks plausible on a globe. Flights between them are invented. */
const AIRPORTS: readonly Point[] = [
  [40.64, -73.78], // New York
  [33.94, -118.41], // Los Angeles
  [41.98, -87.9], // Chicago
  [33.64, -84.43], // Atlanta
  [19.44, -99.07], // Mexico City
  [-23.43, -46.47], // São Paulo
  [-34.82, -58.54], // Buenos Aires
  [51.47, -0.45], // London
  [49.01, 2.55], // Paris
  [50.03, 8.57], // Frankfurt
  [40.47, -3.56], // Madrid
  [41.28, 28.75], // Istanbul
  [25.25, 55.36], // Dubai
  [30.12, 31.41], // Cairo
  [-1.32, 36.93], // Nairobi
  [-26.14, 28.25], // Johannesburg
  [6.58, 3.32], // Lagos
  [28.57, 77.1], // Delhi
  [19.09, 72.87], // Mumbai
  [1.36, 103.99], // Singapore
  [13.69, 100.75], // Bangkok
  [22.31, 113.91], // Hong Kong
  [31.14, 121.81], // Shanghai
  [35.55, 139.78], // Tokyo
  [37.46, 126.44], // Seoul
  [-33.95, 151.18], // Sydney
  [-37.01, 174.79], // Auckland
  [61.17, -149.99], // Anchorage
].map(([latitude = 0, longitude = 0]) => ({ latitude, longitude }));

const AIRLINES = ["UAE", "BAW", "AFR", "DLH", "DAL", "UAL", "SIA", "QFA", "ANA", "THY", "KLM", "CPA"];

const EARTH_NAUTICAL_MILES = 3_440.065;
const TURNAROUND_SECONDS = 45 * 60;
const CLIMB_SECONDS = 25 * 60;
const RADIANS = Math.PI / 180;

/** A different but repeatable number from 0 to 1 for every seed, aircraft and purpose. */
function chance(seed: number, index: number, purpose: number): number {
  let mixed =
    Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^
    Math.imul(index + 1, 0xc2b2ae35) ^
    Math.imul(purpose + 1, 0x27d4eb2f);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d);
  mixed = Math.imul(mixed ^ (mixed >>> 12), 0x297a2d39);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32;
}

/** Angle between two points, seen from the Earth's centre. */
function angleBetween(from: Point, to: Point): number {
  const [a, b] = [from.latitude * RADIANS, to.latitude * RADIANS];
  const across = Math.sin(((to.longitude - from.longitude) * RADIANS) / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * across));
}

function bearing(from: Point, to: Point): number {
  const [a, b] = [from.latitude * RADIANS, to.latitude * RADIANS];
  const turn = (to.longitude - from.longitude) * RADIANS;
  const angle = Math.atan2(
    Math.sin(turn) * Math.cos(b),
    Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(turn),
  );
  return (angle / RADIANS + 360) % 360;
}

/** The point a share of the way along the shortest path. */
function along(from: Point, to: Point, share: number): Point {
  const angle = angleBetween(from, to);
  const [start, end] = [
    Math.sin((1 - share) * angle) / Math.sin(angle),
    Math.sin(share * angle) / Math.sin(angle),
  ];
  const axis = (part: (point: Point) => number) => start * part(from) + end * part(to);
  const x = axis((p) => Math.cos(p.latitude * RADIANS) * Math.cos(p.longitude * RADIANS));
  const y = axis((p) => Math.cos(p.latitude * RADIANS) * Math.sin(p.longitude * RADIANS));
  const z = axis((p) => Math.sin(p.latitude * RADIANS));
  return { latitude: Math.atan2(z, Math.hypot(x, y)) / RADIANS, longitude: Math.atan2(y, x) / RADIANS };
}

/** Flies one aircraft back and forth between two airports for ever. Depends on nothing but its arguments. */
function aircraftAtTime(seed: number, index: number, seconds: number): ReportedAircraft {
  const pick = (purpose: number, size: number) => Math.floor(chance(seed, index, purpose) * size);
  const home = pick(0, AIRPORTS.length);
  const away = (home + 1 + pick(1, AIRPORTS.length - 1)) % AIRPORTS.length;
  const cruiseKnots = 430 + pick(2, 80);
  const cruiseFeet = 30_000 + 1_000 * pick(3, 11);
  const positionAgeSeconds = pick(4, 15);

  const ends = [AIRPORTS[home], AIRPORTS[away]] as [Point, Point];
  const flightSeconds = ((angleBetween(...ends) * EARTH_NAUTICAL_MILES) / cruiseKnots) * 3_600;
  const legSeconds = flightSeconds + TURNAROUND_SECONDS;
  const clock = seconds - positionAgeSeconds + chance(seed, index, 5) * 2 * legSeconds;
  const [from, to] = Math.floor(clock / legSeconds) % 2 === 0 ? ends : [ends[1], ends[0]];
  const flown = clock % legSeconds;
  const onGround = flown >= flightSeconds;

  const identity = {
    icao24: (0x100000 + index).toString(16),
    // Like the real feed, a few aircraft send no callsign.
    callsign:
      chance(seed, index, 6) < 0.02 ? "" : `${AIRLINES[pick(7, AIRLINES.length)]}${1 + pick(8, 9_999)}`,
    positionAgeSeconds,
    onGround,
  };
  if (onGround) {
    return {
      ...identity,
      ...to,
      altitudeFeet: null,
      headingDegrees: 0,
      groundSpeedKnots: 0,
      climbFeetPerMinute: 0,
    };
  }

  const position = along(from, to, flown / flightSeconds);
  const rampSeconds = Math.min(CLIMB_SECONDS, flightSeconds / 2);
  const climbing = flown < rampSeconds ? 1 : flightSeconds - flown < rampSeconds ? -1 : 0;
  return {
    ...identity,
    ...position,
    altitudeFeet: cruiseFeet * Math.min(1, flown / rampSeconds, (flightSeconds - flown) / rampSeconds),
    headingDegrees: bearing(position, to),
    groundSpeedKnots: cruiseKnots,
    climbFeetPerMinute: climbing * (cruiseFeet / (rampSeconds / 60)),
  };
}

/** Invented traffic for tests and offline work. The same seed and time always give the same aircraft. */
export function createSimulated(options: { seed?: number; count?: number } = {}): PositionProvider {
  const { seed = 1, count = 5_000 } = options;
  return {
    name: "simulated",
    // OpenSky's numbers, so development runs at the pace of the real thing.
    allowance: { creditsPerDay: 4_000, creditsPerPoll: 4, reservedCredits: 400, minSeconds: 5 },

    async fetchPositions() {
      const observedAt = Math.floor(Date.now() / 1_000);
      return {
        observedAt,
        aircraft: Array.from({ length: count }, (_, index) => aircraftAtTime(seed, index, observedAt)),
        creditsLeft: null,
      };
    },
  };
}
