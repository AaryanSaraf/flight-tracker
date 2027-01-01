import type { Airport } from "@flight-tracker/contracts";

/** What a flight with stops does before and after the leg it is on. */
export type RestOfRoute = {
  /** Its airports up to the one where the leg begins. Empty if the flight begins there. */
  before: Airport[];
  /** From the one where the leg ends. Empty if the flight ends there. */
  after: Airport[];
};

export function restOfRoute(
  stops: readonly Airport[],
  from: Airport | null,
  to: Airport | null,
): RestOfRoute {
  const at = stops.findIndex((stop, i) => stop.icao === from?.icao && stops[i + 1]?.icao === to?.icao);
  if (at < 0) return { before: [], after: [] };
  const onLeg = (stop: Airport | undefined) => stop?.icao === from?.icao || stop?.icao === to?.icao;
  const [before, after] = [stops.slice(0, at + 1), stops.slice(at + 1)];
  // Flying back to where it came from shows nothing new.
  while (before.length > 1 && onLeg(before.at(-2))) before.pop();
  while (after.length > 1 && onLeg(after[1])) after.shift();
  return { before: before.length > 1 ? before : [], after: after.length > 1 ? after : [] };
}
