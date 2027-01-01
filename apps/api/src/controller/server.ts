import Fastify, { type FastifyInstance } from "fastify";
import type { LiveService } from "../business/service/live.ts";
import type { StatusService } from "../business/service/status.ts";

export type Services = { status: StatusService; live: LiveService };

export function createServer(services: Services, options: { logger?: boolean } = {}): FastifyInstance {
  const server = Fastify({ logger: options.logger ?? false });

  // "Is the process alive?" Touches nothing else, so a database outage can't get us restarted.
  server.get("/health", async () => ({ ok: true }));

  server.get("/v1/status", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return services.status.read();
  });

  // The only answer that changes, so the only one that is cached briefly.
  server.get("/v1/live", async (_request, reply) => {
    const live = services.live.current();
    if (!live) {
      reply.code(503).headers({ "cache-control": "no-store", "retry-after": "2" });
      return { message: "Waiting for the first positions" };
    }
    reply.header("cache-control", "public, max-age=3");
    return live;
  });

  // What belongs to one version never changes, so it can be cached for ever.
  for (const part of ["world", "callsigns"] as const) {
    server.get<{ Params: { version: string } }>(`/v1/snapshots/:version/${part}`, async (request, reply) => {
      const found = services.live[part](Number(request.params.version));
      if (!found) {
        reply.code(404).header("cache-control", "no-store");
        return { message: "This version doesn't exist, or is too old" };
      }
      reply.headers({
        "cache-control": "public, max-age=31536000, immutable",
        "content-type": "application/octet-stream",
        vary: "accept-encoding",
      });
      if (!acceptsBrotli(request.headers["accept-encoding"])) return reply.send(found.plain);
      return reply.header("content-encoding", "br").send(found.brotli);
    });
  }

  return server;
}

function acceptsBrotli(header: string | string[] | undefined): boolean {
  return /(^|,)\s*br\s*(;\s*q=(1|0?\.\d*[1-9]))?\s*(,|$)/.test(String(header ?? ""));
}
