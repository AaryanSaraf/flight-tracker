import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { encodeLandDots, readLandDots } from "../lib/land-dots.ts";
import { landDots } from "../scripts/prepare-land.ts";

const stored = new Uint8Array(readFileSync(new URL("../data/land.bin", import.meta.url)));

test("the prepared dots match the map they come from", () => {
  // If this fails, run `pnpm --filter web land`.
  expect(Buffer.compare(encodeLandDots(landDots()), stored)).toBe(0);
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
