import { brotliCompressSync, constants } from "node:zlib";
import { encodeCallsigns, encodeSnapshot, readSnapshot } from "@flight-tracker/contracts";
import type { Positions } from "../../../data/position-provider.ts";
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

/** Encoded once, for every viewer. */
export type SharedFile = { plain: Buffer<ArrayBuffer>; brotli: Buffer<ArrayBuffer> };

/** The world at one moment. Never changes once it exists, so anyone may cache it for ever. */
export type Version = {
  /** The observation time in Unix seconds. Unlike a counter, it can't be used twice after a restart. */
  version: number;
  observedAt: number;
  worldFile: SharedFile;
  /** In the same order as the aircraft in `worldFile`. */
  callsigns: readonly string[];
  callsignFile: SharedFile;
};

export type Airspace = {
  /** Makes a new version. Null if the picture isn't newer than the one we have. Throws if it's from the future. */
  publish(positions: Positions): Version | null;
  /** Brings back a version saved before a restart. Throws if it can't be read any more. */
  restore(saved: { world: Uint8Array; callsigns: readonly string[] }): void;
  current(): Version | null;
  find(version: number): Version | null;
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
  const paths = createPaths();

  function add(observedAt: number, world: Uint8Array<ArrayBuffer>, callsigns: readonly string[]): Version {
    const secondsAhead = observedAt - Date.now() / 1_000;
    if (secondsAhead > CLOCK_TOLERANCE_SECONDS) {
      throw new Error(`This picture is from ${Math.round(secondsAhead)} seconds in the future`);
    }
    const added: Version = {
      version: observedAt,
      observedAt,
      worldFile: share(world),
      callsigns,
      callsignFile: share(encodeCallsigns(callsigns)),
    };
    versions = [added, ...versions].slice(0, VERSIONS_KEPT);
    paths.add(readSnapshot(world.buffer));
    return added;
  }

  return {
    publish({ observedAt, aircraft }) {
      const newest = versions[0];
      if (newest && observedAt <= newest.observedAt) return null;
      const shown = aircraft
        .filter((one) => one.positionAgeSeconds <= OLDEST_POSITION_SECONDS)
        // A steady order, so the same aircraft stay neighbours from one version to the next.
        .sort((a, b) => (a.icao24 < b.icao24 ? -1 : 1));
      return add(
        observedAt,
        encodeSnapshot(observedAt, shown),
        shown.map((one) => one.callsign),
      );
    },
    restore({ world, callsigns }) {
      const copy = Uint8Array.from(world);
      const { observedAt, count } = readSnapshot(copy.buffer);
      if (count !== callsigns.length)
        throw new Error(`${count} aircraft can't have ${callsigns.length} callsigns`);
      add(observedAt, copy, callsigns);
    },
    current: () => versions[0] ?? null,
    find: (version) => versions.find((one) => one.version === version) ?? null,
    path: paths.find,
  };
}
