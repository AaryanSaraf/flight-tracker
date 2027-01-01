import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";
const shared = { transpilePackages: ["@flight-tracker/contracts"] } satisfies NextConfig;

/** The browser only ever talks to one address, so there is no CORS and no preflight round trip. */
export default (phase: string): NextConfig =>
  phase === PHASE_DEVELOPMENT_SERVER
    ? { ...shared, rewrites: async () => [{ source: "/api/:path*", destination: `${API_URL}/:path*` }] }
    : // Plain files in out/, which the API serves. Nothing on the page needs a server of its own.
      { ...shared, output: "export" };
