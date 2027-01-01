import { type AircraftDetails, aircraftDetailsSchema } from "@flight-tracker/contracts";
import { useEffect, useState } from "react";
import { toIcao24 } from "@/lib/flight-book";

/**
 * Registration, type and path of the selected aircraft. Asks again with every version, for the newest part of
 * the path. Null until it arrives and if nothing is known, and the card does without.
 */
export function useAircraftDetails(
  address: number | null,
  version: number | undefined,
): AircraftDetails | null {
  const [found, setFound] = useState<{ address: number; details: AircraftDetails } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: every version has a longer path
  useEffect(() => {
    if (address === null) return;
    const stopped = new AbortController();
    fetch(`/api/v1/aircraft/${toIcao24(address)}`, { signal: stopped.signal })
      .then(async (response) => {
        if (response.ok) setFound({ address, details: aircraftDetailsSchema.parse(await response.json()) });
      })
      // The browser's console already shows failed requests.
      .catch(() => {});
    return () => stopped.abort();
  }, [address, version]);

  return found && found.address === address ? found.details : null;
}
