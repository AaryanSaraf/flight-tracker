import Fastify, { type FastifyInstance } from "fastify";
import type { StatusService } from "../business/service/status.ts";

export type Services = { status: StatusService };

export function createServer(services: Services, options: { logger?: boolean } = {}): FastifyInstance {
  const server = Fastify({ logger: options.logger ?? false });

  // "Is the process alive?" Touches nothing else, so a database outage can't get us restarted.
  server.get("/health", async () => ({ ok: true }));

  server.get("/v1/status", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return services.status.read();
  });

  return server;
}
