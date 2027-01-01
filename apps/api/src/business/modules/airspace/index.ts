import { brotliCompressSync, constants } from "node:zlib";
import {
  aircraftAt,
  encodeCallsigns,
  encodeSnapshot,
  read3,
  readSnapshot,
  type Snapshot,
} from "@flight-tracker/contracts";
import type { Positions, ReportedAircraft } from "../../../data/position-provider.ts";
import { createPaths, type Path } from "./paths.ts";

/**
 * Some aircraft are reported with a position that is hours old. Past this age, working out where one is now
 * is a guess, and it is also the oldest age the snapshot format can hold.
 */
const OLDEST_POSITION_SECONDS = 255;
/** How far a provider's clock may run ahead of ours. Anything later would block every picture after it. */
const CLOCK_TOLERANCE_SECONDS = 5 * 60;
/** A viewer may ask for a version just after the next one appears, so a few stay available. */
const VERSIONS_KEPT = 5;
/** With less than this share of the last picture's aircraft, the source is in trouble. The sky doesn't empty. */
const SMALLEST_SHARE = 0.5;
/** After this long the last picture is so old that half a new one is better. The page stops predicting then. */
const WORTH_KEEPING_SECONDS = 600;

/** Encoded once, for every viewer. */
export type SharedFile = { plain: Buffer<ArrayBuffer>; brotli: Buffer<ArrayBuffer> };

/** What visitors see of the air at one moment. Never changes once it exists, so anyone may cache it for ever. */
export type Version = {
  /** The observation time in Unix seconds. Unlike a counter, it can't be used twice after a restart. */
  version: number;
  observedAt: number;
  world: Snapshot;
  worldFile: SharedFile;
  /** In the same order as the aircraft in `world`. */
  callsigns: readonly string[];
  callsignFile: SharedFile;
};

/** The addresses of the aircraft that visitors may see. */
export type Shown = ReadonlySet<string>;

export type Airspace = {
  /**
   * Makes a new version, of those in `shown` if that is given. Null if the picture isn't newer than the one we
   * have. Throws if it's from the future.
   */
  publish(positions: Positions, shown?: Shown): Version | null;
  /** Brings back a version saved before a restart. Throws if it can't be read any more. */
  restore(saved: { world: Uint8Array; callsigns: readonly string[] }, shown?: Shown): void;
  current(): Version | null;
  find(version: number): Version | null;
  /** From the newest version, so null if it isn't in the air, or not shown. */
  aircraft(icao24: string): ReportedAircraft | null;
  /** Where we have seen an aircraft on its current flight, oldest first. Null if we haven't seen it lately. */
  path(icao24: string): Path | null;
};

export const share = (bytes: Uint8Array<ArrayBuffer>): SharedFile => ({
  plain: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  // Higher levels make it no smaller until the last, which takes 250 times as long. See docs/PERF.md.
  brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }),
});

export function createAirspace(): Airspace {
  let versions: Version[] = [];
  /** How many were in the air in the newest version's picture, shown or not. */
  let flyingBefore = 0;
  const paths = createPaths();

  function add(observedAt: number, aircraft: readonly ReportedAircraft[], shown?: Shown): Version {
    const secondsAhead = observedAt - Date.now() / 1_000;
    if (secondsAhead > CLOCK_TOLERANCE_SECONDS) {
      throw new Error(`This picture is from ${Math.round(secondsAhead)} seconds in the future`);
    }
    const useful = aircraft.filter((one) => one.positionAgeSeconds <= OLDEST_POSITION_SECONDS);
    // Before those on the ground are left out, because that is where a path ends.
    paths.add(observedAt, useful);
    const flying = useful.filter((one) => !one.onGround);
    const [last] = versions;
    const isShort = last && flying.length < SMALLEST_SHARE * flyingBefore;
    if (isShort && observedAt - last.observedAt < WORTH_KEEPING_SECONDS)
      throw new Error(`Only ${flying.length} aircraft, after ${flyingBefore} in the last picture`);
    flyingBefore = flying.length;
    const visible = flying
      .filter((one) => !shown || shown.has(one.icao24))
      // A steady order, so the same aircraft stay neighbours from one version to the next.
      .sort((a, b) => (a.icao24 < b.icao24 ? -1 : 1));
    const world = encodeSnapshot(observedAt, visible);
    const callsigns = visible.map((one) => one.callsign);
    const added: Version = {
      version: observedAt,
      observedAt,
      world: readSnapshot(world.buffer),
      worldFile: share(world),
      callsigns,
      callsignFile: share(encodeCallsigns(callsigns)),
    };
    versions = [added, ...versions].slice(0, VERSIONS_KEPT);
    return added;
  }

  return {
    publish({ observedAt, aircraft }, shown) {
      const newest = versions[0];
      if (newest && observedAt <= newest.observedAt) return null;
      return add(observedAt, aircraft, shown);
    },
    restore({ world, callsigns }, shown) {
      const saved = readSnapshot(Uint8Array.from(world).buffer);
      if (saved.count !== callsigns.length)
        throw new Error(`${saved.count} aircraft can't have ${callsigns.length} callsigns`);
      add(
        saved.observedAt,
        callsigns.map((callsign, i) => ({ ...aircraftAt(saved, i), callsign })),
        shown,
      );
    },
    current: () => versions[0] ?? null,
    find: (version) => versions.find((one) => one.version === version) ?? null,
    aircraft(icao24) {
      const [newest] = versions;
      if (!newest) return null;
      const { world, callsigns } = newest;
      const address = Number.parseInt(icao24, 16);
      for (let i = 0; i < world.count; i++) {
        if (read3(world.columns.address, i) === address)
          return { ...aircraftAt(world, i), callsign: callsigns[i] ?? "" };
      }
      return null;
    },
    path: paths.find,
  };
}
