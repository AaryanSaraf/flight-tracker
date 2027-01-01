/** Updates normally come every 96 seconds. Later than this, something is wrong at the source. */
const STALE_SECONDS = 5 * 60;

export const isStale = (seconds: number) => seconds > STALE_SECONDS;

/** Coarse on purpose: a number that changes every second draws the eye and says nothing more. */
export function ageInWords(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
