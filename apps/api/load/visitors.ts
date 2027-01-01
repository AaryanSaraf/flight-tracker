// One thread of visitors for load/run.ts. Each request comes at a random moment, as from people who don't know
// about each other. Tools that send a fixed number a second often send them all at its start.
import { Agent, get } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";

export type Visit = { api: string; seconds: number; perSecond: number; shares: Record<string, number> };
/** Milliseconds from when each request was due until its whole answer was there. */
export type Visited = { waits: number[]; bytes: number; failed: number };

const { api, seconds, perSecond, shares }: Visit = workerData;
const agent = new Agent({ keepAlive: true });
const waits: number[] = [];
let [bytes, failed, unanswered, version] = [0, 0, 0, 0];

async function findNewestVersion() {
  const response = await fetch(`${api}/v1/live`).catch(() => null);
  if (response?.ok) version = (await response.json()).version;
}

const someone = () => (0x100000 + Math.floor(Math.random() * 10_000)).toString(16);
const PATHS: Record<string, () => string> = {
  live: () => "/v1/live",
  world: () => `/v1/snapshots/${version}/world`,
  callsigns: () => `/v1/snapshots/${version}/callsigns`,
  flights: () => `/v1/snapshots/${version}/flights`,
  aircraft: () => `/v1/aircraft/${someone()}`,
};
const total = Object.values(shares).reduce((sum, share) => sum + share, 0);
function somePath(): string {
  let left = Math.random() * total;
  for (const [name, share] of Object.entries(shares)) {
    left -= share;
    if (left < 0) return PATHS[name]?.() ?? name;
  }
  return "/";
}

function ask(due: number) {
  unanswered++;
  const end = (ok: boolean) => {
    unanswered--;
    if (ok) waits.push(performance.now() - due);
    else failed++;
  };
  const headers = { "accept-encoding": "gzip, deflate, br, zstd" };
  const request = get(`${api}${somePath()}`, { agent, headers, timeout: 10_000 }, (response) => {
    response.on("data", (part: Buffer) => {
      bytes += part.length;
    });
    response.on("end", () => end(response.statusCode === 200));
  });
  request.on("timeout", () => request.destroy(new Error("No answer")));
  request.on("error", () => end(false));
}

await findNewestVersion();
const timer = setInterval(findNewestVersion, 500);
const until = performance.now() + seconds * 1_000;
let due = performance.now();
while (due < until) {
  while (due <= performance.now()) {
    ask(due);
    due += (-Math.log(1 - Math.random()) * 1_000) / perSecond;
  }
  await sleep(1);
}
while (unanswered > 0) await sleep(10);
clearInterval(timer);
agent.destroy();
parentPort?.postMessage({ waits, bytes, failed } satisfies Visited);
