/** One aircraft in a snapshot, in the units used everywhere outside the provider clients. */
export type SnapshotAircraft = {
  /** The aircraft's 24-bit address, as 6 lowercase hex digits. */
  icao24: string;
  latitude: number;
  longitude: number;
  /** Null when it isn't reported, which is usual on the ground. */
  altitudeFeet: number | null;
  /** Clockwise from north, from 0 to under 360. */
  headingDegrees: number;
  groundSpeedKnots: number;
  climbFeetPerMinute: number;
  /** Seconds between the position and the snapshot's `observedAt`. */
  positionAgeSeconds: number;
  onGround: boolean;
};
