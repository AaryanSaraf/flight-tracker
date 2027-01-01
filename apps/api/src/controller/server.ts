import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { FlightService } from "../business/service/flights.ts";
import type { LiveService } from "../business/service/live.ts";
import type { StatusService } from "../business/service/status.ts";

export type Services = { status: StatusService; live: LiveService; flights: FlightService };

type Shared = NonNullable<ReturnType<LiveService["world"]>>;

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
  function sendVersioned(request: FastifyRequest, reply: FastifyReply, file: Shared | null, type: string) {
    if (!file) {
      reply.code(404).header("cache-control", "no-store");
      return reply.send({ message: "This version doesn't exist, or is too old" });
    }
    reply.headers({
      "cache-control": "public, max-age=31536000, immutable",
      "content-type": type,
      vary: "accept-encoding",
    });
    if (!acceptsBrotli(request.headers["accept-encoding"])) return reply.send(file.plain);
    return reply.header("content-encoding", "br").send(file.brotli);
  }

  for (const part of ["world", "callsigns"] as const) {
    server.get<{ Params: { version: string } }>(`/v1/snapshots/:version/${part}`, async (request, reply) => {
      const file = services.live[part](Number(request.params.version));
      return sendVersioned(request, reply, file, "application/octet-stream");
    });
  }

  server.get<{ Params: { version: string } }>("/v1/snapshots/:version/flights", async (request, reply) => {
    const file = await services.flights.flights(Number(request.params.version));
    if (file !== "later") return sendVersioned(request, reply, file, "application/json");
    reply.code(503).headers({ "cache-control": "no-store", "retry-after": "10" });
    return { message: "The list of routes is still being prepared" };
  });

  server.get<{ Params: { icao24: string } }>("/v1/aircraft/:icao24", async (request, reply) => {
    const { icao24 } = request.params;
    const found = /^[0-9a-f]{6}$/.test(icao24) ? await services.flights.aircraft(icao24) : null;
    // "Not found" is an answer too, and worth as much caching. The page adds newer positions by itself.
    reply.header("cache-control", "public, max-age=60, stale-while-revalidate=600");
    if (found) return found;
    reply.code(404);
    return { message: "Nothing is known about this aircraft" };
  });

  return server;
}

function acceptsBrotli(header: string | string[] | undefined): boolean {
  return /(^|,)\s*br\s*(;\s*q=(1|0?\.\d*[1-9]))?\s*(,|$)/.test(String(header ?? ""));
}
