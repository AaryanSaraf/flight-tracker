/** Minutes for one full turn of the globe. */
export const SPIN_MINUTES = { off: Number.POSITIVE_INFINITY, slow: 3, normal: 1.5, fast: 0.5 } as const;

export type SpinSpeed = keyof typeof SPIN_MINUTES;

const IDLE_SECONDS = 10;

export type SpinConditions = {
  speed: SpinSpeed;
  /** Since the visitor last touched the globe. Zero while they hold it. */
  idleSeconds: number;
  /** From the Earth's centre, in any unit. */
  distance: number;
  openingDistance: number;
  /** Something is selected or searched for, and must not be turned out of sight. */
  busy: boolean;
};

/** Radians a second. Zero unless the visitor has left the globe alone at its opening zoom or further out,
 * with nothing selected. */
export function spinRate({ speed, idleSeconds, distance, openingDistance, busy }: SpinConditions): number {
  // Zooming in and back out lands a hair off the opening distance.
  const zoomedIn = distance < openingDistance * 0.99;
  if (busy || idleSeconds < IDLE_SECONDS || zoomedIn) return 0;
  return (2 * Math.PI) / (SPIN_MINUTES[speed] * 60);
}
