/**
 * Cuts the Earth into areas of about the same size: bands of latitude, each cut into as many pieces as fit.
 * Equal steps of longitude would leave slivers at the poles.
 *
 * Smaller tiles fit the view more closely but need more requests. docs/PERF.md has the comparison.
 */
const DEGREES = 15;
const BANDS = 180 / DEGREES;
const RADIANS = Math.PI / 180;

/** A point on a sphere of radius 1: y through the north pole, z through 0° north 0° east. */
type Point = readonly [x: number, y: number, z: number];

/** `reach` is how far its furthest corner is from its centre, in a straight line. */
export type Tile = { centre: Point; reach: number };

function pointAt(latitude: number, longitude: number): Point {
  const [lat, lng] = [latitude * RADIANS, longitude * RADIANS];
  return [Math.cos(lat) * Math.sin(lng), Math.sin(lat), Math.cos(lat) * Math.cos(lng)];
}

const south = (band: number) => -90 + band * DEGREES;
const PIECES = Array.from({ length: BANDS }, (_, band) =>
  Math.round((360 / DEGREES) * Math.cos((south(band) + DEGREES / 2) * RADIANS)),
);
const FIRST = PIECES.map((_, band) => PIECES.slice(0, band).reduce((sum, pieces) => sum + pieces, 0));

export const TILES: readonly Tile[] = PIECES.flatMap((pieces, band) =>
  Array.from({ length: pieces }, (_, piece) => {
    const [bottom, width] = [south(band), 360 / pieces];
    const west = -180 + piece * width;
    const centre = pointAt(bottom + DEGREES / 2, west + width / 2);
    // The sides are mirror images. The middle of an edge can be further out than its ends.
    const edge = [0, DEGREES / 2, DEGREES].flatMap((up) => [
      pointAt(bottom + up, west),
      pointAt(bottom + up, west + width / 2),
    ]);
    const reach = Math.max(
      ...edge.map(([x, y, z]) => Math.hypot(x - centre[0], y - centre[1], z - centre[2])),
    );
    return { centre, reach };
  }),
);

/** The number of the tile that holds a place. Any longitude will do, also past the date line. */
export function tileAt(latitude: number, longitude: number): number {
  const band = Math.min(BANDS - 1, Math.floor((latitude + 90) / DEGREES));
  const pieces = PIECES[band] ?? 1;
  const turn = (((longitude + 180) % 360) + 360) % 360;
  return (FIRST[band] ?? 0) + Math.min(pieces - 1, Math.floor((turn / 360) * pieces));
}
