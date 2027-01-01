import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const FIXTURE = "apps/api/test/fixtures/boundaries/src";

function violations(): Promise<string[]> {
  const args = [FIXTURE, "--config", ".dependency-cruiser.cjs", "--output-type", "json"];
  return new Promise((resolve, reject) => {
    execFile(`${root}/node_modules/.bin/depcruise`, args, { cwd: root, maxBuffer: 1e8 }, (_error, stdout) => {
      try {
        const found: { from: string; rule: { name: string } }[] = JSON.parse(stdout).summary.violations;
        resolve(found.map((v) => `${v.from.replace(`${FIXTURE}/`, "")}: ${v.rule.name}`).sort());
      } catch (error) {
        reject(error);
      }
    });
  });
}

// The fixture breaks each rule on purpose. Without this, a typo in a pattern would switch a rule off
// and `pnpm boundaries` would stay green.
test("every boundary rule catches its violation, and nothing else is flagged", async () => {
  expect(await violations()).toEqual(
    [
      "business/modules/alpha/calls-a-service.ts: modules-ignore-services",
      "business/modules/alpha/picks-the-lock.ts: modules-use-the-front-door",
      "business/service/knows-http.ts: business-ignores-http",
      "business/service/picks-the-lock.ts: services-use-the-front-door",
      "business/service/runs-sql.ts: only-data-talks-to-postgres",
      "controller/skips-the-service.ts: controller-only-calls-services",
      "data/cycle-a.ts: no-cycles", // reported once per cycle
      "data/looks-up.ts: data-is-the-bottom",
    ].sort(),
  );
});
