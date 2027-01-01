// `pnpm load` runs the real program under load and prints the numbers for docs/PERF.md. It needs `pnpm db:up`.
// Not part of CI, whose machines are slow and shared.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { createDatabase } from "../src/data/database.ts";
import type { Visit, Visited } from "./visitors.ts";

const TARGET = { requestsPerSecond: 1_000, ms: 50 };
/** Long enough for at least one new version, which comes every 5 seconds here. */
const SECONDS = 6;
/** One thread can't read the answers fast enough, and would measure its own queue. */
const THREADS = 4;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://flight:flight@127.0.0.1:5439/flight_tracker";
/** Its own tables, so it can't touch what the development copy has learned about its credits. */
const SCHEMA = "load_test";
const API = "http://127.0.0.1:4300";
/** What visitors ask: the API itself, or for example a web server in front of it. */
const ASKED = process.env.LOAD_THROUGH ?? API;
/** `pnpm load visitors` measures only what has that in its name. */
const ONLY = process.argv[2] ?? "";

const database = createDatabase(DATABASE_URL);
await database.query(`drop schema if exists ${SCHEMA} cascade`);
await database.query(`create schema ${SCHEMA}`);

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const api = spawn(process.execPath, ["--import", file("outside.ts"), file("../src/main.ts")], {
  env: {
    PATH: process.env.PATH,
    PORT: new URL(API).port,
    DATABASE_URL: `${DATABASE_URL}?options=-c%20search_path%3D${SCHEMA}`,
    POSITION_PROVIDER: "opensky",
    OPENSKY_CLIENT_ID: "invented",
    OPENSKY_CLIENT_SECRET: "invented",
  },
  stdio: ["ignore", "ignore", "inherit"],
});

const get = (path: string) => fetch(`${API}/v1/${path}`).catch(() => null);
let version = 0;
async function newestVersion() {
  const response = await get("live");
  if (response?.ok) version = (await response.json()).version;
}

/** Seconds of processor time used so far, and megabytes of memory in use. */
function usage() {
  const [time = "", kilobytes = ""] = execFileSync("ps", ["-o", "cputime=,rss=", "-p", String(api.pid)])
    .toString()
    .trim()
    .split(/\s+/);
  const seconds = time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  return { seconds, megabytes: Math.round(Number(kilobytes) / 1_024) };
}

/** Every viewer asks for the first two with each version, and for the others now and then. */
const VISITORS = { live: 45, world: 45, callsigns: 3, flights: 3, aircraft: 4 };

async function measure(shares: Visit["shares"], requestsPerSecond: number) {
  const before = usage();
  const visit: Visit = { api: ASKED, seconds: SECONDS, perSecond: requestsPerSecond / THREADS, shares };
  const visited = await Promise.all(
    Array.from({ length: THREADS }, async (): Promise<Visited> => {
      const [answer] = await once(
        new Worker(new URL("visitors.ts", import.meta.url), { workerData: visit }),
        "message",
      );
      return answer;
    }),
  );
  const after = usage();
  const waits = visited.flatMap((one) => one.waits).sort((a, b) => a - b);
  const slowest = (share: number) => Number((waits[Math.ceil(waits.length * share) - 1] ?? 0).toFixed(1));
  const sum = (of: "bytes" | "failed") => visited.reduce((total, one) => total + one[of], 0);
  return {
    "requests/s": Math.round(waits.length / SECONDS),
    "middle ms": slowest(0.5),
    "95% ms": slowest(0.95),
    "99% ms": slowest(0.99),
    "slowest ms": slowest(1),
    "MB/s": Math.round(sum("bytes") / SECONDS / 1_048_576),
    "processor %": Math.round((100 * (after.seconds - before.seconds)) / SECONDS),
    "memory MB": after.megabytes,
    failed: sum("failed"),
  };
}

try {
  const ready = async () => (await get(`snapshots/${version}/flights`))?.ok;
  const giveUp = Date.now() + 30_000;
  while (!(await ready())) {
    if (Date.now() > giveUp) throw new Error("The API didn't get ready");
    await sleep(200);
    await newestVersion();
  }

  const { requestsPerSecond: rate } = TARGET;
  const plans: [name: string, shares: Visit["shares"], requestsPerSecond: number][] = [
    ...Object.keys(VISITORS).map((name): (typeof plans)[number] => [`only ${name}`, { [name]: 1 }, rate]),
    ["visitors", VISITORS, rate],
    ...[2, 4, 8].map((more): (typeof plans)[number] => [`${more} x visitors`, VISITORS, more * rate]),
  ];
  const rows: Record<string, Awaited<ReturnType<typeof measure>>> = {};
  for (const [name, shares, requestsPerSecond] of plans) {
    if (name.includes(ONLY)) rows[name] = await measure(shares, requestsPerSecond);
  }
  console.table(rows);

  const { visitors } = rows;
  if (visitors) {
    const fast = visitors["requests/s"] >= 0.95 * rate && visitors["95% ms"] <= TARGET.ms;
    console.log(`${fast && visitors.failed === 0 ? "Within" : "Missed"} the target for visitors:`, TARGET);
    if (!fast || visitors.failed > 0) process.exitCode = 1;
  }
} finally {
  if (api.exitCode === null) {
    api.kill("SIGTERM");
    await once(api, "exit");
  }
  await database.query(`drop schema if exists ${SCHEMA} cascade`);
  await database.close();
}
