import { useEffect, useState, useSyncExternalStore } from "react";
import type { LiveFeed } from "@/lib/live-feed";

const RECHECK_MS = 10_000;

/** How old the newest picture is, in seconds. Null before there is one. */
export function useAge(feed: LiveFeed): number | null {
  const { latest } = useSyncExternalStore(feed.subscribe, feed.state, feed.state);
  const [, recheck] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => recheck((count) => count + 1), RECHECK_MS);
    return () => clearInterval(timer);
  }, []);
  return latest && feed.now() - latest.live.observedAt;
}
