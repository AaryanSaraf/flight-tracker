/**
 * The dots that draw the land, prepared by scripts/prepare-land.ts. Working them out in the browser blocked
 * the page for 325 ms. 5 bytes each, column by column, little-endian like the aircraft.
 */
const BYTES_PER_DOT = 5;
const LATITUDE_STEP = 180 / 2 ** 16;
const LONGITUDE_STEP = 360 / 2 ** 16;
/** Share of the Earth's radius. */
const RADIUS_STEP = 1 / 2 ** 16;

/** Degrees, and the dot's radius as a share of the Earth's. */
export type LandDot = { latitude: number; longitude: number; radius: number };

function columnsOf(buffer: ArrayBuffer, count: number) {
  return {
    latitude: new Int16Array(buffer, 0, count),
    longitude: new Int16Array(buffer, 2 * count, count),
    radius: new Uint8Array(buffer, 4 * count, count),
  };
}

export function encodeLandDots(dots: readonly LandDot[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(BYTES_PER_DOT * dots.length);
  const columns = columnsOf(bytes.buffer, dots.length);
  dots.forEach((dot, i) => {
    columns.latitude[i] = Math.round(dot.latitude / LATITUDE_STEP);
    columns.longitude[i] = Math.round(dot.longitude / LONGITUDE_STEP);
    columns.radius[i] = Math.round(dot.radius / RADIUS_STEP);
  });
  return bytes;
}

export function readLandDots(buffer: ArrayBuffer): LandDot[] {
  const count = buffer.byteLength / BYTES_PER_DOT;
  const columns = columnsOf(buffer, count);
  return Array.from({ length: count }, (_, i) => ({
    latitude: (columns.latitude[i] ?? 0) * LATITUDE_STEP,
    longitude: (columns.longitude[i] ?? 0) * LONGITUDE_STEP,
    radius: (columns.radius[i] ?? 0) * RADIUS_STEP,
  }));
}
