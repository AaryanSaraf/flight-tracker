import { createFeed } from "./business/modules/feed/index.ts";
import { createStatusService } from "./business/service/status.ts";
import { loadConfig } from "./config.ts";
import { createServer } from "./controller/server.ts";
import { createDatabase } from "./data/database.ts";

// The only file that knows every layer: it builds each part and hands it to the one above.
const config = loadConfig(process.env);
const database = createDatabase(config.DATABASE_URL);
const feed = createFeed();
const server = createServer({ status: createStatusService({ feed, database }) }, { logger: true });

server.addHook("onClose", () => database.close());
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close());
}

await server.listen({ host: config.HOST, port: config.PORT });
