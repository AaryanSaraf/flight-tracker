import { brotliDecompressSync } from "node:zlib";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { FlightService } from "../business/service/flights.ts";
import type { LiveService } from "../business/service/live.ts";
import type { RefreshService } from "../business/service/refresh.ts";
import type { StatusService } from "../business/service/status.ts";
import { servePage } from "./page.ts";

export type Services = {
  status: StatusService;
  live: LiveService;
  flights: FlightService;
  refresh: RefreshService;
};

/** Vercel's CDN asks again in the background while it sends what it has, for at most this long. */
const LONGEST_FRESH = 60;
const WHILE_REFRESHING = 60;
/** And keeps sending it if we can't answer. */
const A_DAY = 86_400;

export function createServer(
  services: Services,
  options: { logger?: boolean; page?: string; refreshSecret?: string } = {},
): FastifyInstance {
  // Only what goes wrong. Two lines for each request would be 36 GB a day at 1,000 requests a second.
  const server = Fastify({
    logger: options.logger ? { level: "warn" } : false,
    // The page asks under /api, because it has the same address.
    rewriteUrl: ({ url = "/" }) => url.replace(/^\/api(?=\/)/, ""),
  });

  // What went wrong is for the log. Visitors can't use it, and it can name our machines.
  server.setErrorHandler<FastifyError>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    reply.code(status).header("cache-control", "no-store");
    return reply.send({
      message: status < 500 ? error.message : "Something went wrong. Try again in a moment",
    });
  });

  if (options.page) servePage(server, options.page);

  // "Is the process alive?" Touches nothing else, so a database outage can't get us restarted.
  server.get("/health", async () => ({ ok: true }));

  server.get("/v1/status", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return services.status.read();
  });

  // Nothing changes until the next update is due, so until then a CDN can answer everybody.
  server.get("/v1/live", async (_request, reply) => {
    const live = await services.live.current();
    if (!live) {
      reply.code(503).headers({ "cache-control": "no-store", "retry-after": "2" });
      return { message: "Waiting for the first positions" };
    }
    const fresh = Math.min(LONGEST_FRESH, Math.max(1, Math.floor(live.nextUpdateAt - live.answeredAt)));
    reply.header("cache-control", forCdn(fresh, WHILE_REFRESHING));
    return live;
  });

  // Needs no database. The page asks for it only if it has nothing else to show.
  server.get("/v1/spare", async (_request, reply) => {
    const spare = await services.live.spare();
    if (spare) {
      reply.header("cache-control", forCdn(10 * 60, A_DAY));
      return spare;
    }
    reply.code(404).header("cache-control", "no-store");
    return { message: "There is no spare copy" };
  });

  // What belongs to one version never changes, so it can be cached for ever.
  const files = [
    ["world", "application/octet-stream"],
    ["callsigns", "application/octet-stream"],
    ["flights", "application/json"],
  ] as const;
  for (const [part, type] of files) {
    server.get<{ Params: { version: string } }>(`/v1/snapshots/:version/${part}`, async (request, reply) => {
      const version = await services.live.version(Number(request.params.version));
      if (!version) {
        reply.code(404).header("cache-control", "no-store");
        return { message: "This version doesn't exist, or is too old" };
      }
      const file = version[part];
      if (!file) {
        reply.code(503).headers({ "cache-control": "no-store", "retry-after": "10" });
        return { message: "The list of routes is still being prepared" };
      }
      reply.headers({
        "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
        "content-type": type,
        vary: "accept-encoding",
      });
      // Every browser of the last ten years can read it. Unpacking is for tools that can't.
      if (!acceptsBrotli(request.headers["accept-encoding"])) return reply.send(brotliDecompressSync(file));
      return reply.header("content-encoding", "br").send(file);
    });
  }

  server.get<{ Params: { icao24: string } }>("/v1/aircraft/:icao24", async (request, reply) => {
    const { icao24 } = request.params;
    const found = /^[0-9a-f]{6}$/.test(icao24) ? await services.flights.aircraft(icao24) : null;
    // "Not found" is an answer too, and worth as much caching. The page adds newer positions by itself.
    reply.header("cache-control", forCdn(60, 600, 60));
    if (found) return found;
    reply.code(404);
    return { message: "Nothing is known about this aircraft" };
  });

  // Vercel calls this once a day, with the secret that it and we know.
  server.get("/v1/refresh", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const { refreshSecret } = options;
    if (!refreshSecret || request.headers.authorization !== `Bearer ${refreshSecret}`) {
      reply.code(401);
      return { message: "Only the daily schedule may do this" };
    }
    await services.refresh.run();
    return { ok: true };
  });

  return server;
}

/** For how many seconds a CDN answers by itself, and how long it may send an old answer while it asks again. */
function forCdn(fresh: number, refreshing: number, inBrowser = 0): string {
  return `public, max-age=${inBrowser}, s-maxage=${fresh}, stale-while-revalidate=${refreshing}, stale-if-error=${A_DAY}`;
}

function acceptsBrotli(header: string | string[] | undefined): boolean {
  return /(^|,)\s*br\s*(;\s*q=(1|0?\.\d*[1-9]))?\s*(,|$)/.test(String(header ?? ""));
}
