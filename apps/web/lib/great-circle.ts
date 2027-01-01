/** A point on a sphere of radius 1: y through the north pole, z through 0° north 0° east. */
export type Point = readonly [x: number, y: number, z: number];

const EARTH_KM = 6_371;
const RADIANS = Math.PI / 180;

export function pointAt({ latitude, longitude }: { latitude: number; longitude: number }): Point {
  const [lat, lng] = [latitude * RADIANS, longitude * RADIANS];
  return [Math.cos(lat) * Math.sin(lng), Math.sin(lat), Math.cos(lat) * Math.cos(lng)];
}

/** Seen from the Earth's centre. */
function angleBetween(a: Point, b: Point): number {
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  // More exact for small angles than the arccosine alone.
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

export const kilometresBetween = (a: Point, b: Point) => angleBetween(a, b) * EARTH_KM;

/** The shortest way over the ground, with a point at least every `step` radians. Both ends are included. */
export function shortestWay(a: Point, b: Point, step = 0.02): Point[] {
  const angle = angleBetween(a, b);
  const parts = Math.max(1, Math.ceil(angle / step));
  // For points that coincide or are opposite each other there is no one shortest way.
  if (Math.sin(angle) < 1e-6) return [a, b];
  return Array.from({ length: parts + 1 }, (_, i) => {
    const [start, end] = [Math.sin((1 - i / parts) * angle), Math.sin((i / parts) * angle)];
    const along = (axis: 0 | 1 | 2) => (a[axis] * start + b[axis] * end) / Math.sin(angle);
    return [along(0), along(1), along(2)];
  });
}
