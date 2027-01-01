"use client";

import dynamic from "next/dynamic";

// WebGL can't render on the server, and three.js is by far the largest download on the page,
// so it loads after the page itself is visible.
export const GlobeView = dynamic(() => import("./ui/globe"), {
  ssr: false,
  loading: () => <p className="grid h-full place-items-center text-muted-foreground">Loading globe…</p>,
});
