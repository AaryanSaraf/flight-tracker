"use client";

import type { Live } from "@flight-tracker/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ageInWords, isStale } from "@/lib/age";
import type { LiveFeed } from "@/lib/live-feed";

/** OpenSky and adsb.lol both ask to be named. Simulated aircraft must never pass for real ones. */
const SOURCES: Record<Live["source"], { name: string; url?: string }> = {
  simulated: { name: "simulated aircraft" },
  opensky: { name: "OpenSky Network", url: "https://opensky-network.org" },
  adsblol: { name: "adsb.lol", url: "https://www.adsb.lol" },
};

const RECHECK_MS = 10_000;

/** How many aircraft, from where, and how old the picture is. */
export function FeedStatus({ feed }: { feed: LiveFeed }) {
  const { latest, failing } = useSyncExternalStore(feed.subscribe, feed.state, feed.state);
  const [, recheck] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => recheck((count) => count + 1), RECHECK_MS);
    return () => clearInterval(timer);
  }, []);

  if (!latest) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {failing ? "Can’t reach the flight data. Trying again…" : "Loading aircraft…"}
      </p>
    );
  }

  const age = feed.now() - latest.live.observedAt;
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
