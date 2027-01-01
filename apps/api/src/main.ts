import { waitUntil } from "@vercel/functions";
import { createAirspace } from "./business/modules/airspace/index.ts";
import { createFeed } from "./business/modules/feed/index.ts";
import { createFlights, createRefresh } from "./business/modules/flights/index.ts";
import { createFlightService } from "./business/service/flights.ts";
import { createLiveService } from "./business/service/live.ts";
import { createStatusService } from "./business/service/status.ts";
import { createUpdateService } from "./business/service/updates.ts";
import { type Config, loadConfig } from "./config.ts";
import { createServer } from "./controller/server.ts";
import { createDatabase, prepared } from "./data/database.ts";
import { createDirectoryStore } from "./data/directory-store.ts";
import { createFeedStore } from "./data/feed-store.ts";
import type { PositionProvider } from "./data/position-provider.ts";
import { createAdsbLol } from "./data/providers/adsblol.ts";
import { createOpenSky } from "./data/providers/opensky.ts";
import { createSimulated, createSimulatedDirectory } from "./data/providers/simulated.ts";
import { createStandingData } from "./data/providers/standing-data.ts";
import { createBlobSpareStore, noSpareStore } from "./data/spare-store.ts";
import { createTrackStore } from "./data/track-store.ts";

function createProvider(config: Config): PositionProvider {
  switch (config.POSITION_PROVIDER) {
    case "simulated":
      return createSimulated();
    case "opensky":
      return createOpenSky({
        clientId: config.OPENSKY_CLIENT_ID,
        clientSecret: config.OPENSKY_CLIENT_SECRET,
      });
    case "adsblol":
      return createAdsbLol();
  }
}

// The only file that knows every layer: it builds each part and hands it to the one above. On Vercel many
// copies of this run at once and each can vanish at any moment, so nothing here is the only one of its kind.
const config = loadConfig(process.env);
const database = createDatabase(config.DATABASE_URL);
const tables = prepared(database);
const provider = createProvider(config);
const source = provider.name;
// Not the server's log: this can be needed before the server exists.
const warn = (problem: unknown, message: string) => console.error(message, problem);
// Invented aircraft have invented routes, so working offline downloads nothing.
const simulated = config.POSITION_PROVIDER === "simulated";
const directory = createDirectoryStore(tables);
const refresh = createRefresh({ store: directory, files: simulated ? [] : createStandingData(), warn });
const flights = createFlights({ directory: simulated ? createSimulatedDirectory() : directory });
const store = createFeedStore(tables);
const tracks = createTrackStore(tables);
const spares = config.BLOB_STORE_ID ? createBlobSpareStore() : noSpareStore;
const airspace = createAirspace({ source, store });
const feed = createFeed({ provider, store });
const updates = createUpdateService({ feed, flights, store, tracks, spares, warn });

let updating = Promise.resolve();
const server = createServer(
  {
    status: createStatusService({ feed, database }),
    live: createLiveService({
      feed,
      airspace,
      spares,
      watched(seen) {
        updating = updates.ifDue(seen);
        // Without this, Vercel stops everything as soon as the answer is sent. Elsewhere it does nothing.
        waitUntil(updating);
      },
    }),
    flights: createFlightService({ source, airspace, flights, tracks }),
    refresh,
  },
  { logger: true, page: config.WEB_ROOT, refreshSecret: config.CRON_SECRET },
);

server.addHook("onClose", async () => {
  await updating;
  await database.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close());
}

// Not awaited. Vercel connects the server once this file has loaded, so waiting for that here would never end.
void server.listen({ host: config.HOST, port: config.PORT }).then((address) => {
  console.log(`Listening at ${address}`);
  // Online the daily schedule does this.
  if (!config.VERCEL) void refresh.run();
});
