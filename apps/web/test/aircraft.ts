import {
  encodeSnapshot,
  readSnapshot,
  type Snapshot,
  type SnapshotAircraft,
} from "@flight-tracker/contracts";

/** An airliner over the Atlantic's middle, flying east. */
export const AIRLINER: SnapshotAircraft = {
  icao24: "abc123",
  latitude: 0,
  longitude: 0,
  altitudeFeet: 35_000,
  headingDegrees: 90,
  groundSpeedKnots: 480,
  climbFeetPerMinute: 0,
  positionAgeSeconds: 0,
  onGround: false,
};

export const snapshotOf = (observedAt: number, ...aircraft: Partial<SnapshotAircraft>[]): Snapshot =>
  readSnapshot(
    encodeSnapshot(
      observedAt,
      aircraft.map((one) => ({ ...AIRLINER, ...one })),
    ).buffer,
  );
