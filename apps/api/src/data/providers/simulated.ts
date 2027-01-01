import { type Airline, type Airport, withoutLeadingZeros } from "@flight-tracker/contracts";
import type { Directory } from "../directory.ts";
import type { PositionProvider, ReportedAircraft } from "../position-provider.ts";

type Point = { latitude: number; longitude: number };

/** Real airports, so the traffic looks plausible on a globe. Flights between them are invented. */
const AIRPORTS: readonly Airport[] = (
  [
    ["KJFK", "JFK", "New York", "John F Kennedy International Airport", 40.64, -73.78],
    ["KLAX", "LAX", "Los Angeles", "Los Angeles International Airport", 33.94, -118.41],
    ["KORD", "ORD", "Chicago", "O'Hare International Airport", 41.98, -87.9],
    ["KATL", "ATL", "Atlanta", "Hartsfield-Jackson Airport", 33.64, -84.43],
    ["MMMX", "MEX", "Mexico City", "Benito Juárez International Airport", 19.44, -99.07],
    ["SBGR", "GRU", "São Paulo", "Guarulhos International Airport", -23.43, -46.47],
    ["SAEZ", "EZE", "Buenos Aires", "Ezeiza International Airport", -34.82, -58.54],
    ["EGLL", "LHR", "London", "Heathrow Airport", 51.47, -0.45],
    ["LFPG", "CDG", "Paris", "Charles de Gaulle Airport", 49.01, 2.55],
    ["EDDF", "FRA", "Frankfurt", "Frankfurt Airport", 50.03, 8.57],
    ["LEMD", "MAD", "Madrid", "Barajas Airport", 40.47, -3.56],
    ["LTFM", "IST", "Istanbul", "Istanbul Airport", 41.28, 28.75],
    ["OMDB", "DXB", "Dubai", "Dubai International Airport", 25.25, 55.36],
    ["HECA", "CAI", "Cairo", "Cairo International Airport", 30.12, 31.41],
    ["HKJK", "NBO", "Nairobi", "Jomo Kenyatta International Airport", -1.32, 36.93],
    ["FAOR", "JNB", "Johannesburg", "O. R. Tambo International Airport", -26.14, 28.25],
    ["DNMM", "LOS", "Lagos", "Murtala Muhammed International Airport", 6.58, 3.32],
    ["VIDP", "DEL", "Delhi", "Indira Gandhi International Airport", 28.57, 77.1],
    ["VABB", "BOM", "Mumbai", "Chhatrapati Shivaji International Airport", 19.09, 72.87],
    ["WSSS", "SIN", "Singapore", "Changi Airport", 1.36, 103.99],
    ["VTBS", "BKK", "Bangkok", "Suvarnabhumi Airport", 13.69, 100.75],
    ["VHHH", "HKG", "Hong Kong", "Hong Kong International Airport", 22.31, 113.91],
    ["ZSPD", "PVG", "Shanghai", "Pudong International Airport", 31.14, 121.81],
    ["RJTT", "HND", "Tokyo", "Haneda Airport", 35.55, 139.78],
    ["RKSI", "ICN", "Seoul", "Incheon International Airport", 37.46, 126.44],
    ["YSSY", "SYD", "Sydney", "Kingsford Smith International Airport", -33.95, 151.18],
    ["NZAA", "AKL", "Auckland", "Auckland Airport", -37.01, 174.79],
    ["PANC", "ANC", "Anchorage", "Ted Stevens Airport", 61.17, -149.99],
  ] as const
).map(([icao, iata, city, name, latitude, longitude]) => ({ icao, iata, city, name, latitude, longitude }));

const AIRLINES: readonly Airline[] = (
  [
    ["UAE", "EK", "Emirates"],
    ["BAW", "BA", "British Airways"],
    ["AFR", "AF", "Air France"],
    ["DLH", "LH", "Lufthansa"],
    ["DAL", "DL", "Delta Air Lines"],
    ["UAL", "UA", "United Airlines"],
    ["SIA", "SQ", "Singapore Airlines"],
    ["QFA", "QF", "Qantas"],
    ["ANA", "NH", "All Nippon Airways"],
    ["THY", "TK", "Turkish Airlines"],
    ["KLM", "KL", "KLM"],
    ["CPA", "CX", "Cathay Pacific"],
  ] as const
).map(([icao, iata, name]) => ({ icao, iata, name }));

const TYPES = ["BOEING 777-300ER", "BOEING 787-9 Dreamliner", "AIRBUS A-320", "AIRBUS A-350-900"];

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

/** What stays the same about one aircraft, whatever the time. */
function aircraftIdentity(seed: number, index: number) {
  const pick = (purpose: number, size: number) => Math.floor(chance(seed, index, purpose) * size);
  const home = pick(0, AIRPORTS.length);
  const away = (home + 1 + pick(1, AIRPORTS.length - 1)) % AIRPORTS.length;
  return {
    pick,
    /** Where its flight goes after that, for 1 in 20, as in the real list. */
    beyond:
      chance(seed, index, 10) < 0.05
        ? AIRPORTS[(home + 1 + pick(11, AIRPORTS.length - 1)) % AIRPORTS.length]
        : undefined,
    ends: [AIRPORTS[home], AIRPORTS[away]] as [Airport, Airport],
    icao24: (0x100000 + index).toString(16),
    // Like the real feed, a few aircraft send no callsign.
    callsign:
      chance(seed, index, 6) < 0.02 ? "" : `${AIRLINES[pick(7, AIRLINES.length)]?.icao}${1 + pick(8, 9_999)}`,
  };
}

/** Flies one aircraft back and forth between two airports for ever. Depends on nothing but its arguments. */
function aircraftAtTime(seed: number, index: number, seconds: number): ReportedAircraft {
  const { pick, ends, icao24, callsign } = aircraftIdentity(seed, index);
  const cruiseKnots = 430 + pick(2, 80);
  const cruiseFeet = 30_000 + 1_000 * pick(3, 11);
  const positionAgeSeconds = pick(4, 15);

  const flightSeconds = ((angleBetween(...ends) * EARTH_NAUTICAL_MILES) / cruiseKnots) * 3_600;
  const legSeconds = flightSeconds + TURNAROUND_SECONDS;
  const clock = seconds - positionAgeSeconds + chance(seed, index, 5) * 2 * legSeconds;
  const [from, to] = Math.floor(clock / legSeconds) % 2 === 0 ? ends : [ends[1], ends[0]];
  const flown = clock % legSeconds;
  const onGround = flown >= flightSeconds;

  const identity = { icao24, callsign, positionAgeSeconds, onGround };
  if (onGround) {
    return {
      ...identity,
      latitude: to.latitude,
      longitude: to.longitude,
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

type Invention = { seed?: number; count?: number };
const INVENTION = { seed: 1, count: 5_000 };

/** Who the invented aircraft are. Needs the same options as the aircraft. */
export function createSimulatedDirectory(options: Invention = {}): Directory {
  const { seed, count } = { ...INVENTION, ...options };
  const stops = new Map<string, string[]>();
  for (let index = 0; index < count; index++) {
    const { callsign, ends, beyond } = aircraftIdentity(seed, index);
    if (!callsign) continue;
    // Out and back under one callsign, like many real flights with stops. A few also go on from there.
    const [home, away] = ends;
    const onward = beyond ? [beyond.icao] : [];
    stops.set(withoutLeadingZeros(callsign), [home.icao, away.icao, home.icao, ...onward]);
  }
  return {
    ready: async () => true,
    airlines: async (codes) => AIRLINES.filter(({ icao }) => codes.includes(icao)),
    airports: async (codes) => AIRPORTS.filter(({ icao }) => codes.includes(icao)),
    async routes(callsigns) {
      return new Map(
        callsigns.flatMap((callsign) => {
          const found = stops.get(callsign);
          return found ? [[callsign, found]] : [];
        }),
      );
    },
    async aircraft(icao24) {
      const index = Number.parseInt(icao24, 16) - 0x100000;
      if (!(index >= 0 && index < count)) return null;
      const type = TYPES[Math.floor(chance(seed, index, 9) * TYPES.length)] ?? null;
      return { registration: `SIM-${index}`, type };
    },
  };
}

/** Invented traffic for tests and offline work. The same seed and time always give the same aircraft. */
export function createSimulated(options: Invention = {}): PositionProvider {
  const { seed, count } = { ...INVENTION, ...options };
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
