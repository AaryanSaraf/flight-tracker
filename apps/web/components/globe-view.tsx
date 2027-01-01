"use client";

import dynamic from "next/dynamic";
import { catchError } from "next/error";
import type { LiveFeed } from "@/lib/live-feed";

// WebGL can't render on the server, and three.js is by far the largest download on the page,
// so it loads after the page itself is visible.
const Globe = dynamic(() => import("./ui/globe"), {
  ssr: false,
  loading: () => <p className="grid h-full place-items-center text-muted-foreground">Loading globe…</p>,
});

/** Without this, a browser that can't start WebGL would lose the whole page, not only the globe. */
const GlobeBoundary = catchError(() => (
  <p role="alert" className="grid h-full place-items-center px-8 text-center text-muted-foreground">
    The globe couldn’t load. It needs WebGL, which may be turned off in this browser.
  </p>
));

export function GlobeView({ feed }: { feed: LiveFeed }) {
  return (
    <GlobeBoundary>
      <Globe feed={feed} />
    </GlobeBoundary>
  );
}
