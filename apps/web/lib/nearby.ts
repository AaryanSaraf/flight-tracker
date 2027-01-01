import { LATITUDE_STEPS, LONGITUDE_STEPS, read3, type Snapshot } from "@flight-tracker/contracts";
import type { Point } from "./great-circle.ts";

/** Addresses of the aircraft nearest to a place, the nearest first. */
export function nearestTo(snapshot: Snapshot, [x, y, z]: Point, count: number): number[] {
  const { latitude, longitude, address } = snapshot.columns;
  const closeness = new Float32Array(snapshot.count);
  for (let i = 0; i < snapshot.count; i++) {
    const lat = (read3(latitude, i) / LATITUDE_STEPS - 0.5) * Math.PI;
    const lng = (read3(longitude, i) / LONGITUDE_STEPS - 0.5) * 2 * Math.PI;
    closeness[i] = Math.cos(lat) * (Math.sin(lng) * x + Math.cos(lng) * z) + Math.sin(lat) * y;
  }
  return Array.from({ length: snapshot.count }, (_, i) => i)
    .sort((a, b) => (closeness[b] ?? 0) - (closeness[a] ?? 0))
    .slice(0, count)
    .map((i) => read3(address, i));
}
