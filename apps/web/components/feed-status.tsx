"use client";

import type { Live } from "@flight-tracker/contracts";
import { useSyncExternalStore } from "react";
import { ageInWords, isStale } from "@/lib/age";
import type { LiveFeed } from "@/lib/live-feed";
import { useAge } from "./use-age";

/** OpenSky and adsb.lol both ask to be named. Simulated aircraft must never pass for real ones. */
const SOURCES: Record<Live["source"], { name: string; url?: string }> = {
  simulated: { name: "simulated aircraft" },
  opensky: { name: "OpenSky Network", url: "https://opensky-network.org" },
  adsblol: { name: "adsb.lol", url: "https://www.adsb.lol" },
};

/** How many aircraft, from where, and how old the picture is. */
export function FeedStatus({ feed }: { feed: LiveFeed }) {
  const { latest, failing } = useSyncExternalStore(feed.subscribe, feed.state, feed.state);
  const age = useAge(feed);

  if (!latest || age === null) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {failing ? "Can’t reach the flight data. Trying again…" : "Loading aircraft…"}
      </p>
    );
  }

  const { name, url } = SOURCES[latest.live.source];
  const count = latest.snapshot.count.toLocaleString("en");
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 text-sm text-muted-foreground">
      <p>
        {url ? (
          <>
            {count} aircraft from{" "}
            <a href={url} className="underline underline-offset-2 hover:text-foreground">
              {name}
            </a>
          </>
        ) : (
          `${count} ${name}`
        )}
      </p>
      <p>Updated {ageInWords(age)}</p>
      <p role="status" className="text-foreground empty:hidden">
        {isStale(age) ? "Waiting for newer positions" : ""}
      </p>
    </div>
  );
}
