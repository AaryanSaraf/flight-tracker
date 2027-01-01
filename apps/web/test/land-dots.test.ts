import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import listed from "../data/land-tiles.json" with { type: "json" };
import { encodeLandDots, readLandDots } from "../lib/land-dots.ts";
import { landDots, landTiles } from "../scripts/prepare-land.ts";

const stored = new Uint8Array(readFileSync(new URL("../data/land.bin", import.meta.url)));

test("the prepared dots match the map they come from", () => {
  // If this fails, run `pnpm --filter web land`.
  expect(Buffer.compare(encodeLandDots(landDots()), stored)).toBe(0);
});

test("so do the finer dots, and the list of tiles that have any", () => {
  const { version, tiles } = landTiles();
  expect(listed).toEqual({ version, tiles: [...tiles.keys()] });
  const folder = new URL(`../public/land/${version}/`, import.meta.url);
  expect(readdirSync(folder)).toHaveLength(tiles.size);
  for (const [tile, bytes] of tiles) {
    expect(Buffer.compare(bytes, readFileSync(new URL(`${tile}.bin`, folder))), `tile ${tile}`).toBe(0);
  }
});

test("dots survive being stored, to within 300 m", () => {
  const dots = landDots();
  const read = readLandDots(stored.buffer);
  expect(read).toHaveLength(dots.length);
  dots.forEach((dot, i) => {
    expect(Math.abs((read[i]?.latitude ?? 99) - dot.latitude)).toBeLessThan(0.003);
    // The far edge of the map is the same place as the near one.
    expect(Math.abs((read[i]?.longitude ?? 99) - dot.longitude) % 360).toBeLessThan(0.003);
  });
});
