import { createAirspace } from "../../src/business/modules/airspace/index.ts";
import { createFeed } from "../../src/business/modules/feed/index.ts";
import { createFlights } from "../../src/business/modules/flights/index.ts";
import { createFlightService } from "../../src/business/service/flights.ts";
import { createHistoryService } from "../../src/business/service/history.ts";
import { createLiveService } from "../../src/business/service/live.ts";
import { createStatusService } from "../../src/business/service/status.ts";
import { createServer } from "../../src/controller/server.ts";
import type { Directory } from "../../src/data/directory.ts";
import type { FeedStore } from "../../src/data/feed-store.ts";
import type { PositionProvider } from "../../src/data/position-provider.ts";
import { createSimulated, createSimulatedDirectory } from "../../src/data/providers/simulated.ts";

/** Remembers nothing, like a new database. */
const emptyStore: FeedStore = {
  savePoll: async () => {},
  saveSnapshot: async () => {},
  lastPoll: async () => null,
  lastSnapshot: async () => null,
};

/** The whole API as main.ts builds it, without a network or a database. */
export async function createTestApi(
  options: {
    provider?: PositionProvider;
    store?: FeedStore;
    directory?: Directory;
    ping?: () => Promise<boolean>;
    page?: string;
    warn?: (problem: unknown, message: string) => void;
  } = {},
) {
  const {
    provider = createSimulated({ count: 50 }),
    store = emptyStore,
    directory = createSimulatedDirectory({ count: 50 }),
    ping = async () => true,
  } = options;
  const airspace = createAirspace();
  const flights = createFlights({ directory });
  const history = createHistoryService({
    source: provider.name,
    airspace,
    flights,
    store,
    warn: options.warn ?? (() => {}),
  });
  const feed = createFeed({
    provider,
    onPoll: history.record,
    memory: await history.restore(),
  });
  const server = createServer(
    {
      status: createStatusService({ feed, database: { ping } }),
      live: createLiveService({ feed, airspace }),
      flights: createFlightService({ airspace, flights }),
    },
    { page: options.page ?? "" },
  );
  server.addHook("onClose", () => feed.stop());
  return server;
}
