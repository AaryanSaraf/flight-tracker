import { defineConfig } from "vitest/config";

// Needs `pnpm db:up`. Kept apart so `pnpm test` runs anywhere, including the harness sandbox.
export default defineConfig({ test: { include: ["apps/api/test/**/*.db.test.ts"] } });
