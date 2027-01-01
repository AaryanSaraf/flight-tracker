import { createAirspace } from "./business/modules/airspace/index.ts";
import { createFeed } from "./business/modules/feed/index.ts";
import { createFlights, createRefresh } from "./business/modules/flights/index.ts";
import { createFlightService } from "./business/service/flights.ts";
import { createHistoryService } from "./business/service/history.ts";
import { createLiveService } from "./business/service/live.ts";
import { createStatusService } from "./business/service/status.ts";
import { type Config, loadConfig } from "./config.ts";
import { createServer } from "./controller/server.ts";
import { createDatabase } from "./data/database.ts";
import { createDirectoryStore } from "./data/directory-store.ts";
import { createFeedStore } from "./data/feed-store.ts";
import type { PositionProvider } from "./data/position-provider.ts";
import { createAdsbLol } from "./data/providers/adsblol.ts";
import { createOpenSky } from "./data/providers/opensky.ts";
import { createSimulated, createSimulatedDirectory } from "./data/providers/simulated.ts";
import { createStandingData } from "./data/providers/standing-data.ts";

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

// The only file that knows every layer: it builds each part and hands it to the one above.
const config = loadConfig(process.env);
const database = createDatabase(config.DATABASE_URL);
const provider = createProvider(config);
const airspace = createAirspace();
// Not the server's log: this can be needed before the server exists.
const warn = (problem: unknown, message: string) => console.error(message, problem);
// Invented aircraft have invented routes, so working offline downloads nothing.
const simulated = config.POSITION_PROVIDER === "simulated";
const directory = createDirectoryStore(database);
const refresh = createRefresh({ store: directory, files: simulated ? [] : createStandingData(), warn });
const flights = createFlights({ directory: simulated ? createSimulatedDirectory() : directory });
const history = createHistoryService({
  source: provider.name,
  airspace,
  flights,
  store: createFeedStore(database),
  warn,
});
const feed = createFeed({
  provider,
  onPoll: history.record,
  memory: await history.restore(),
});
const server = createServer(
  {
    status: createStatusService({ feed, database }),
    live: createLiveService({ feed, airspace }),
    flights: createFlightService({ airspace, flights }),
  },
  { logger: true, page: config.WEB_ROOT },
);

server.addHook("onClose", async () => {
  await Promise.all([feed.stop(), refresh.stop()]);
  await database.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close());
}

console.log(`Listening at ${await server.listen({ host: config.HOST, port: config.PORT })}`);
refresh.start();
