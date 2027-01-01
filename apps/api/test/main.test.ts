import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

// Runs the real program, because only main.ts knows how the parts are connected.
test("starts even when the database is down and says so, and stops when asked", async () => {
  const api = spawn(process.execPath, [main], {
    env: { PATH: process.env.PATH, PORT: "0", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    let address = "";
    for await (const line of createInterface({ input: api.stdout })) {
      address = /http:\/\/[\d.:]+/.exec(line)?.[0] ?? "";
      if (address) break;
    }
    expect((await fetch(`${address}/v1/live`)).status).toBe(500);
    expect(await (await fetch(`${address}/v1/status`)).json()).toMatchObject({ database: "down" });
  } finally {
    api.kill("SIGTERM");
  }
  const [code] = await once(api, "exit");
  expect(code).toBe(0);
});
