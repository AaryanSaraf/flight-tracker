// Turns the countries in data/globe.json into the dots the globe draws: data/land.bin for the whole Earth, and
// the dots in between, for a closer look, in public/land. Run `pnpm --filter web land` after changing any of it.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cellToBoundary, cellToCenterChild, cellToLatLng, greatCircleDistance, polygonToCells } from "h3-js";
import { encodeLandDots, type LandDot } from "../lib/land-dots.ts";
import { tileAt } from "../lib/tiles.ts";

/** Sizes of the hexagon grid: about 110 km from one dot to the next, and about 45. */
const COARSE = 3;
const FINE = 4;
/** Share of its hexagon that a dot fills, from centre to edge. */
const FILL = 0.22;

type Countries = {
  features: {
    geometry:
      | { type: "Polygon"; coordinates: number[][][] }
      | { type: "MultiPolygon"; coordinates: number[][][][] };
  }[];
};

const file = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));

function landCells(resolution: number): Set<string> {
  const { features } = JSON.parse(readFileSync(file("data/globe.json"), "utf8")) as Countries;
  return new Set(
    features.flatMap(({ geometry }) => {
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      return polygons.flatMap((polygon) => polygonToCells(polygon, resolution, true));
    }),
  );
}

function dotIn(cell: string): LandDot {
  const centre = cellToLatLng(cell);
  const [corner = centre] = cellToBoundary(cell);
  const [latitude, longitude] = centre;
  return { latitude, longitude, radius: FILL * greatCircleDistance(centre, corner, "rads") };
}

export const landDots = (): LandDot[] => [...landCells(COARSE)].sort().map(dotIn);

/**
 * The finer grid has a dot exactly where each coarse one is, and six more around it. Only those are kept, so
 * they can appear in between while the others stay where they are.
 */
export function landTiles(): { version: string; tiles: Map<number, Uint8Array<ArrayBuffer>> } {
  const drawnAlready = new Set([...landCells(COARSE)].map((cell) => cellToCenterChild(cell, FINE)));
  const inTile = new Map<number, LandDot[]>();
  for (const cell of [...landCells(FINE)].sort()) {
    if (drawnAlready.has(cell)) continue;
    const dot = dotIn(cell);
    const tile = tileAt(dot.latitude, dot.longitude);
    inTile.set(tile, [...(inTile.get(tile) ?? []), dot]);
  }
  const tiles = new Map(
    [...inTile].sort(([a], [b]) => a - b).map(([tile, dots]) => [tile, encodeLandDots(dots)]),
  );
  const hash = createHash("sha256");
  for (const [tile, bytes] of tiles) hash.update(`${tile}:`).update(bytes);
  return { version: hash.digest("hex").slice(0, 8), tiles };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dots = landDots();
  const bytes = encodeLandDots(dots);
  writeFileSync(file("data/land.bin"), bytes);
  console.log(`${dots.length} dots, ${bytes.length} bytes`);

  const { version, tiles } = landTiles();
  rmSync(file("public/land"), { recursive: true, force: true });
  mkdirSync(file(`public/land/${version}`), { recursive: true });
  let total = 0;
  for (const [tile, bytes] of tiles) {
    writeFileSync(file(`public/land/${version}/${tile}.bin`), bytes);
    total += bytes.length;
  }
  // The version is in the address, so browsers can keep the files for ever.
  writeFileSync(file("data/land-tiles.json"), `${JSON.stringify({ version, tiles: [...tiles.keys()] })}\n`);
  console.log(`${tiles.size} tiles, ${total} bytes`);
}
