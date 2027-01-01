import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import {
  aircraftAt,
  CALLSIGN_LENGTH,
  encodeCallsigns,
  encodeSnapshot,
  read3,
  readCallsigns,
  readSnapshot,
  type Snapshot,
} from "@flight-tracker/contracts";
import type { FeedStore, Newest, SavedVersion } from "../../../data/feed-store.ts";
import type { Positions, ReportedAircraft } from "../../../data/position-provider.ts";

/**
 * Some aircraft are reported with a position that is hours old. Past this age, working out where one is now
 * is a guess, and it is also the oldest age the snapshot format can hold.
 */
const OLDEST_POSITION_SECONDS = 255;
/** How far a provider's clock may run ahead of ours. Anything later would block every picture after it. */
const CLOCK_TOLERANCE_SECONDS = 5 * 60;
/** With less than this share of the last picture's aircraft, the source is in trouble. The sky doesn't empty. */
const SMALLEST_SHARE = 0.5;
/** After this long the last picture is so old that half a new one is better. The page stops predicting then. */
const WORTH_KEEPING_SECONDS = 600;

/** What the last picture was like. */
export type Before = {
  /** Unix seconds. */
  observedAt: number;
  /** How many were in the air, shown or not. */
  flying: number;
};

/** The aircraft of a picture that are worth something. */
export type Useful = {
  observedAt: number;
  /** Also those on the ground, because that is where a path ends. */
  all: ReportedAircraft[];
  /** In a steady order, so the same aircraft stay neighbours from one version to the next. */
  flying: ReportedAircraft[];
};

/**
 * Null if the picture isn't newer than the last one, because a version never changes. Throws if it's from the
 * future, or if so many aircraft are missing that the source must be in trouble.
 */
export function usefulOf({ observedAt, aircraft }: Positions, before: Before | null): Useful | null {
  if (before && observedAt <= before.observedAt) return null;
  const secondsAhead = observedAt - Date.now() / 1_000;
  if (secondsAhead > CLOCK_TOLERANCE_SECONDS)
    throw new Error(`This picture is from ${Math.round(secondsAhead)} seconds in the future`);
  const all = aircraft.filter((one) => one.positionAgeSeconds <= OLDEST_POSITION_SECONDS);
  const flying = all.filter((one) => !one.onGround).sort((a, b) => (a.icao24 < b.icao24 ? -1 : 1));
  const isShort = before && flying.length < SMALLEST_SHARE * before.flying;
  if (isShort && observedAt - before.observedAt < WORTH_KEEPING_SECONDS)
    throw new Error(`Only ${flying.length} aircraft, after ${before.flying} in the last picture`);
  return { observedAt, all, flying };
}

/** What everybody downloads, made once. */
export function filesOf(observedAt: number, shown: readonly ReportedAircraft[]) {
  return {
    world: compress(encodeSnapshot(observedAt, shown)),
    callsigns: compress(encodeCallsigns(shown.map((one) => one.callsign))),
  };
}

export const compress = (bytes: Uint8Array): Buffer<ArrayBuffer> =>
  // Higher levels make it no smaller until the last, which takes 250 times as long. See docs/PERF.md.
  brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });

function findAircraft(world: Snapshot, callsigns: ArrayBuffer, icao24: string): ReportedAircraft | null {
  const letters = readCallsigns(callsigns, world.count);
  const address = Number.parseInt(icao24, 16);
  for (let i = 0; i < world.count; i++) {
    if (read3(world.columns.address, i) !== address) continue;
    const callsign = letters.subarray(CALLSIGN_LENGTH * i, CALLSIGN_LENGTH * (i + 1));
    return { ...aircraftAt(world, i), callsign: Buffer.from(callsign).toString("latin1").trimEnd() };
  }
  return null;
}

/** The pictures that are saved, which every copy of the API shares. */
export type Airspace = {
  /** People who ask at the same moment share one question to the database. */
  newest(): Promise<Newest>;
  version(observedAt: number): Promise<SavedVersion | null>;
  /** From the newest version, so null if it isn't in the air, or not shown. */
  aircraft(icao24: string): Promise<ReportedAircraft | null>;
};

/** Only a cache. A version never changes, so an old answer is as good as a new one. */
const VERSIONS_IN_MEMORY = 3;

export function createAirspace(deps: {
  source: string;
  store: Pick<FeedStore, "newest" | "version">;
}): Airspace {
  const { source, store } = deps;
  const versions = new Map<number, Promise<SavedVersion | null>>();
  /** Unpacking takes longer than all else about a click, and people click on the same version. */
  const unpacked = new WeakMap<SavedVersion, { world: Snapshot; callsigns: ArrayBuffer }>();
  let asking: Promise<Newest> | undefined;

  function newest() {
    asking ??= store.newest(source).finally(() => {
      asking = undefined;
    });
    return asking;
  }

  async function version(observedAt: number) {
    // Anything else can't be a moment in Unix seconds, and would only bother the database.
    if (!Number.isInteger(observedAt) || observedAt < 1 || observedAt > 1e10) return null;
    const known = versions.get(observedAt);
    if (known) return known;
    const found = store.version(source, observedAt);
    versions.set(observedAt, found);
    const forget = () => versions.delete(observedAt);
    found.then((one) => one ?? forget(), forget);
    const [oldest] = versions.keys();
    if (versions.size > VERSIONS_IN_MEMORY && oldest !== undefined) versions.delete(oldest);
    return found;
  }

  return {
    newest,
    version,
    async aircraft(icao24) {
      const last = (await newest()).version;
      const files = last && (await version(last.observedAt));
      if (!files) return null;
      const plain = unpacked.get(files) ?? {
        world: readSnapshot(unpack(files.world)),
        callsigns: unpack(files.callsigns),
      };
      unpacked.set(files, plain);
      return findAircraft(plain.world, plain.callsigns, icao24);
    },
  };
}

const unpack = (file: Uint8Array): ArrayBuffer => Uint8Array.from(brotliDecompressSync(file)).buffer;
