import type { SnapshotAircraft } from "./aircraft.ts";

/**
 * Every aircraft at one moment, in 16 bytes each. docs/TDD.md explains the choice of fields.
 *
 * A 12-byte header (format, three zero bytes, count, observedAt), then one column after another. Altitude
 * comes first because its 2-byte numbers must start at an even offset. Numbers are little-endian.
 */
const FORMAT = 1;
const HEADER_BYTES = 12;
const BYTES_PER_AIRCRAFT = 16;

const FEET_PER_STEP = 25;
const UNKNOWN_ALTITUDE = -32_768;
export const KNOTS_PER_STEP = 4;
const CLIMB_PER_STEP = 128;
export const LATITUDE_STEPS = 2 ** 24 - 1;
export const LONGITUDE_STEPS = 2 ** 24;
const ON_GROUND = 1;

/** Views into the received bytes, not copies, so they can go to the GPU as they are. */
export type Snapshot = {
  /** Unix seconds. */
  observedAt: number;
  count: number;
  columns: {
    /** Steps of 25 ft. -32768 means unknown. */
    altitude: Int16Array<ArrayBuffer>;
    /** 3 bytes per aircraft, lowest first. The same goes for latitude and longitude. */
    address: Uint8Array<ArrayBuffer>;
    /** From -90° at 0 to 90° at the highest value. */
    latitude: Uint8Array<ArrayBuffer>;
    /** From -180° at 0, in steps of 1/2^24 of a turn. */
    longitude: Uint8Array<ArrayBuffer>;
    /** Steps of 1/256 of a turn, clockwise from north. */
    heading: Uint8Array<ArrayBuffer>;
    /** Steps of 4 knots. */
    groundSpeed: Uint8Array<ArrayBuffer>;
    /** Steps of 128 ft/min. */
    climb: Int8Array<ArrayBuffer>;
    /** Seconds. */
    positionAge: Uint8Array<ArrayBuffer>;
    /** Bit 0: on the ground. */
    flags: Uint8Array<ArrayBuffer>;
  };
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function columnsOf(buffer: ArrayBuffer, count: number): Snapshot["columns"] {
  let offset = HEADER_BYTES;
  const take = (bytesEach: number) => {
    const start = offset;
    offset += bytesEach * count;
    return start;
  };
  return {
    altitude: new Int16Array(buffer, take(2), count),
    address: new Uint8Array(buffer, take(3), 3 * count),
    latitude: new Uint8Array(buffer, take(3), 3 * count),
    longitude: new Uint8Array(buffer, take(3), 3 * count),
    heading: new Uint8Array(buffer, take(1), count),
    groundSpeed: new Uint8Array(buffer, take(1), count),
    climb: new Int8Array(buffer, take(1), count),
    positionAge: new Uint8Array(buffer, take(1), count),
    flags: new Uint8Array(buffer, take(1), count),
  };
}

function write3(column: Uint8Array, index: number, value: number) {
  column[3 * index] = value & 0xff;
  column[3 * index + 1] = (value >> 8) & 0xff;
  column[3 * index + 2] = (value >> 16) & 0xff;
}

/** One value of a 3-byte column. */
export function read3(column: Uint8Array, index: number): number {
  const at = 3 * index;
  return (column[at] ?? 0) | ((column[at + 1] ?? 0) << 8) | ((column[at + 2] ?? 0) << 16);
}

/** Values too large for their column are stored as the largest that fits. */
export function encodeSnapshot(
  observedAt: number,
  aircraft: readonly SnapshotAircraft[],
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEADER_BYTES + BYTES_PER_AIRCRAFT * aircraft.length);
  const header = new DataView(bytes.buffer);
  header.setUint8(0, FORMAT);
  header.setUint32(4, aircraft.length, true);
  header.setUint32(8, observedAt, true);

  const columns = columnsOf(bytes.buffer, aircraft.length);
  aircraft.forEach((one, i) => {
    columns.altitude[i] =
      one.altitudeFeet === null
        ? UNKNOWN_ALTITUDE
        : clamp(Math.round(one.altitudeFeet / FEET_PER_STEP), UNKNOWN_ALTITUDE + 1, 32_767);
    write3(columns.address, i, Number.parseInt(one.icao24, 16));
    write3(columns.latitude, i, Math.round(((one.latitude + 90) / 180) * LATITUDE_STEPS));
    write3(
      columns.longitude,
      i,
      Math.round(((one.longitude + 180) / 360) * LONGITUDE_STEPS) % LONGITUDE_STEPS,
    );
    columns.heading[i] = Math.round((one.headingDegrees / 360) * 256) % 256;
    columns.groundSpeed[i] = clamp(Math.round(one.groundSpeedKnots / KNOTS_PER_STEP), 0, 255);
    columns.climb[i] = clamp(Math.round(one.climbFeetPerMinute / CLIMB_PER_STEP), -128, 127);
    columns.positionAge[i] = clamp(Math.round(one.positionAgeSeconds), 0, 255);
    columns.flags[i] = one.onGround ? ON_GROUND : 0;
  });
  return bytes;
}

export function readSnapshot(buffer: ArrayBuffer): Snapshot {
  if (buffer.byteLength < HEADER_BYTES) throw new Error("This snapshot is cut short");
  const header = new DataView(buffer);
  const format = header.getUint8(0);
  if (format !== FORMAT)
    throw new Error(`This snapshot has format ${format}, and only ${FORMAT} is understood`);
  const count = header.getUint32(4, true);
  if (buffer.byteLength !== HEADER_BYTES + BYTES_PER_AIRCRAFT * count) {
    throw new Error(`A snapshot of ${count} aircraft can't be ${buffer.byteLength} bytes long`);
  }
  return { observedAt: header.getUint32(8, true), count, columns: columnsOf(buffer, count) };
}

/** One aircraft in full, for a card or a list. Drawing uses the columns instead. */
export function aircraftAt({ columns, count }: Snapshot, index: number): SnapshotAircraft {
  if (!Number.isInteger(index) || index < 0 || index >= count)
    throw new RangeError(`No aircraft at ${index}`);
  const value = (column: Int16Array | Int8Array | Uint8Array) => column[index] ?? 0;
  const altitude = value(columns.altitude);
  return {
    icao24: read3(columns.address, index).toString(16).padStart(6, "0"),
    latitude: (read3(columns.latitude, index) / LATITUDE_STEPS) * 180 - 90,
    longitude: (read3(columns.longitude, index) / LONGITUDE_STEPS) * 360 - 180,
    altitudeFeet: altitude === UNKNOWN_ALTITUDE ? null : altitude * FEET_PER_STEP,
    headingDegrees: (value(columns.heading) / 256) * 360,
    groundSpeedKnots: value(columns.groundSpeed) * KNOTS_PER_STEP,
    climbFeetPerMinute: value(columns.climb) * CLIMB_PER_STEP,
    positionAgeSeconds: value(columns.positionAge),
    onGround: (value(columns.flags) & ON_GROUND) !== 0,
  };
}
