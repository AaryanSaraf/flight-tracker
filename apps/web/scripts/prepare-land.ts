// Turns the countries in data/globe.json into the dots the globe draws, in data/land.bin.
// Run `pnpm --filter web land` after changing either.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cellToBoundary, cellToLatLng, greatCircleDistance, polygonToCells } from "h3-js";
import { encodeLandDots, type LandDot } from "../lib/land-dots.ts";

/** Size of the hexagon grid: about 110 km from one dot to the next. */
const RESOLUTION = 3;
/** Share of its hexagon that a dot fills, from centre to edge. */
const FILL = 0.22;

type Countries = {
  features: {
    geometry:
      | { type: "Polygon"; coordinates: number[][][] }
      | { type: "MultiPolygon"; coordinates: number[][][][] };
  }[];
};

const file = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));

export function landDots(): LandDot[] {
  const { features } = JSON.parse(readFileSync(file("globe.json"), "utf8")) as Countries;
  const cells = new Set(
    features.flatMap(({ geometry }) => {
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      return polygons.flatMap((polygon) => polygonToCells(polygon, RESOLUTION, true));
    }),
  );
  return [...cells].sort().map((cell) => {
    const centre = cellToLatLng(cell);
    const [corner = centre] = cellToBoundary(cell);
    const [latitude, longitude] = centre;
    return { latitude, longitude, radius: FILL * greatCircleDistance(centre, corner, "rads") };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dots = landDots();
  const bytes = encodeLandDots(dots);
  writeFileSync(file("land.bin"), bytes);
  console.log(`${dots.length} dots, ${bytes.length} bytes`);
}
