import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";

export default {
  // The browser test builds into its own folder, because the build fixes API_URL for good.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  transpilePackages: ["@flight-tracker/contracts"],
  // The browser only ever talks to this origin, so there is no CORS and no preflight round trip.
  rewrites: async () => [{ source: "/api/:path*", destination: `${API_URL}/:path*` }],
} satisfies NextConfig;
