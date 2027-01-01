/** Minutes for one full turn of the globe. */
export const SPIN_MINUTES = { off: Number.POSITIVE_INFINITY, slow: 3, normal: 1.5, fast: 0.5 } as const;

export type SpinSpeed = keyof typeof SPIN_MINUTES;

/** Long enough that the globe doesn't pull while somebody zooms or presses keys. */
const PAUSE_SECONDS = 1;

/** What the visitor picked counts until they leave. Without that, the globe stops for a chosen flight. */
export function spinSpeed(
  picked: SpinSpeed | null,
  { following, reducedMotion }: { following: boolean; reducedMotion: boolean },
): SpinSpeed {
  return picked ?? (following || reducedMotion ? "off" : "normal");
}

export type SpinConditions = {
  speed: SpinSpeed;
  /** Since the visitor last touched the globe. Below zero while they hold it. */
  idleSeconds: number;
  /** From 1 at the opening view to nearly 0 at the ground, where the same turn moves the view much further. */
  share: number;
};

/** Radians a second. Zero while the visitor moves the globe. */
export function spinRate({ speed, idleSeconds, share }: SpinConditions): number {
  if (idleSeconds < PAUSE_SECONDS) return 0;
  return (share * 2 * Math.PI) / (SPIN_MINUTES[speed] * 60);
}
