"use client";

import { useEffect, useState } from "react";
import { createLiveFeed } from "@/lib/live-feed";
import { FeedStatus } from "./feed-status";
import { GlobeView } from "./globe-view";

/** Shares one feed between everything that shows aircraft. */
export function Tracker() {
  const [feed] = useState(() => createLiveFeed());
  useEffect(() => feed.start(), [feed]);

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr]">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 px-8 py-5">
        <h1 className="text-xl font-medium tracking-tight">Flight tracker</h1>
        <FeedStatus feed={feed} />
      </header>
      <main className="min-h-0">
        <GlobeView feed={feed} />
      </main>
    </div>
  );
}
