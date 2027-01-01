import { defineConfig } from "@playwright/test";

const SITE = "http://127.0.0.1:3200";

// `pnpm perf` measures the production build on this computer's GPU and prints the numbers for docs/PERF.md.
// Not part of CI, whose machines have no GPU. Every API answer is invented. The API is there to serve the page.
export default defineConfig({
  testDir: ".",
  testMatch: "*.perf.ts",
  reporter: [["list"]],
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: SITE,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    launchOptions: {
      // Without these, every frame waits for the screen and a fast page looks the same as a barely fast enough one.
      args: ["--disable-gpu-vsync", "--disable-frame-rate-limit"],
    },
  },
  webServer: {
    command: "pnpm run build && node ../api/src/main.ts",
    cwd: "..",
    env: { PORT: "3200", POSITION_PROVIDER: "simulated", WEB_ROOT: "out" },
    url: SITE,
  },
});
