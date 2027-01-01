import { createAirspace } from "../../src/business/modules/airspace/index.ts";
import { createFeed } from "../../src/business/modules/feed/index.ts";
import { createFlights, type Refresh } from "../../src/business/modules/flights/index.ts";
import { createFlightService } from "../../src/business/service/flights.ts";
import { createLiveService } from "../../src/business/service/live.ts";
import { createStatusService } from "../../src/business/service/status.ts";
import { createUpdateService } from "../../src/business/service/updates.ts";
import { createServer } from "../../src/controller/server.ts";
import type { Directory } from "../../src/data/directory.ts";
import type { FeedStore } from "../../src/data/feed-store.ts";
import type { PositionProvider } from "../../src/data/position-provider.ts";
import { createSimulated, createSimulatedDirectory } from "../../src/data/providers/simulated.ts";
import { noSpareStore, type SpareStore } from "../../src/data/spare-store.ts";
import type { TrackStore } from "../../src/data/track-store.ts";
import { createMemoryFeedStore, createMemoryTrackStore } from "./memory-stores.ts";

/** The whole API as main.ts builds it, without a network, and without a database unless one is given. */
export function createTestApi(
  options: {
    provider?: PositionProvider;
    store?: FeedStore;
    tracks?: TrackStore;
    spares?: SpareStore;
    directory?: Directory;
    refresh?: Refresh;
    refreshSecret?: string;
    ping?: () => Promise<boolean>;
    page?: string;
    warn?: (problem: unknown, message: string) => void;
  } = {},
) {
  const {
    provider = createSimulated({ count: 50 }),
    store = createMemoryFeedStore(),
    tracks = createMemoryTrackStore(),
    spares = noSpareStore,
    directory = createSimulatedDirectory({ count: 50 }),
    refresh = { run: async () => {} },
    ping = async () => true,
    warn = () => {},
  } = options;
  const source = provider.name;
  const airspace = createAirspace({ source, store });
  const flights = createFlights({ directory });
  const feed = createFeed({ provider, store });
  const updates = createUpdateService({ feed, flights, store, tracks, spares, warn });
  let updating = Promise.resolve();
  const server = createServer(
    {
      status: createStatusService({ feed, database: { ping } }),
      live: createLiveService({
        feed,
        airspace,
        spares,
        watched(seen) {
          updating = updates.ifDue(seen);
        },
      }),
      flights: createFlightService({ source, airspace, flights, tracks }),
      refresh,
    },
    { page: options.page ?? "", refreshSecret: options.refreshSecret ?? "" },
  );
  server.addHook("onClose", () => updating);
  return server;
}
