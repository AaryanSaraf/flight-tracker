import { accessSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FastifyInstance } from "fastify";

/** Their names change with their content. */
const NEVER_CHANGE = ["/_next/static/", "/land/"];

/** Serves the built page from the same address as the data, so one process is the whole site. */
export function servePage(server: FastifyInstance, folder: string) {
  const root = resolve(folder);
  // Better not to start than to run without a page. The host then keeps the version before this one.
  accessSync(join(root, "index.html"));

  // Loaded only here. Online the page comes from a CDN, and Vercel's own module loader can't load this library.
  server.register(import("@fastify/static"), {
    root,
    // `pnpm build` leaves a smaller copy beside each file.
    preCompressed: true,
    cacheControl: false,
    setHeaders(reply, path) {
      const fixed = NEVER_CHANGE.some((start) => path.slice(root.length).startsWith(start));
      reply.headers({
        "cache-control": fixed
          ? "public, max-age=31536000, immutable"
          : // Browsers always ask again, so they never miss a new version. A CDN answers them, even without us.
            "public, max-age=0, s-maxage=60, stale-if-error=86400",
        "x-content-type-options": "nosniff",
      });
    },
  });

  server.setNotFoundHandler((request, reply) => {
    reply.code(404);
    if (!request.url.startsWith("/v1/")) return reply.sendFile("404.html");
    return reply.header("cache-control", "no-store").send({ message: "There is nothing at this address" });
  });
}
