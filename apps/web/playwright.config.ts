import { defineConfig } from "@playwright/test";

const SITE = "http://127.0.0.1:4100";

// Tests the production build, served by the API as it is online. The development build says nothing about real
// speed or size. Own port, and never an already running server: that could be another checkout's code.
// Uses the installed Chrome, so there is no browser to download. Needs `pnpm db:up`.
export default defineConfig({
  testDir: "e2e",
  // GitHub's machines have no graphics chip, and take seconds to draw what takes milliseconds elsewhere.
  ...(process.env.CI && { workers: 1, timeout: 90_000, expect: { timeout: 20_000 } }),
  use: {
    baseURL: SITE,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "pnpm run build && node ../api/src/main.ts",
    env: { PORT: "4100", POSITION_PROVIDER: "simulated", WEB_ROOT: "out" },
    url: SITE,
  },
});
