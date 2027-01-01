import { defineConfig } from "@playwright/test";

const API = "http://127.0.0.1:4100";
const WEB = "http://127.0.0.1:3100";

// Tests the production build, because the development build says nothing about real speed or size.
// Own ports and build folder, and never an already running server: that could be another checkout's code.
// Uses the installed Chrome, so there is no browser to download. Needs `pnpm db:up`.
export default defineConfig({
  testDir: "e2e",
  // GitHub's machines have no graphics chip, and take seconds to draw what takes milliseconds elsewhere.
  ...(process.env.CI && { workers: 1, timeout: 90_000, expect: { timeout: 20_000 } }),
  use: {
    baseURL: WEB,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "node ../api/src/main.ts",
      env: { PORT: "4100", POSITION_PROVIDER: "simulated" },
      url: `${API}/health`,
    },
    {
      command: "pnpm exec next build && pnpm exec next start --hostname 127.0.0.1 --port 3100",
      env: { API_URL: API, NEXT_DIST_DIR: ".next-e2e" },
      url: WEB,
    },
  ],
});
