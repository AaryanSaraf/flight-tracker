import { defineConfig } from "@playwright/test";

const WEB = "http://127.0.0.1:3200";

// `pnpm perf` measures the production build on this computer's GPU and prints the numbers for docs/PERF.md.
// Not part of CI, whose machines have no GPU. Every API answer is invented, so it needs no API and no internet.
export default defineConfig({
  testDir: ".",
  testMatch: "*.perf.ts",
  reporter: [["list"]],
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: WEB,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    launchOptions: {
      // Without these, every frame waits for the screen and a fast page looks the same as a barely fast enough one.
      args: ["--disable-gpu-vsync", "--disable-frame-rate-limit"],
    },
  },
  webServer: {
    command: "pnpm exec next build && pnpm exec next start --hostname 127.0.0.1 --port 3200",
    cwd: "..",
    env: { API_URL: "http://127.0.0.1:1", NEXT_DIST_DIR: ".next-perf" },
    url: WEB,
  },
});
