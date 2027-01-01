import { createAirspace } from "../../src/business/modules/airspace/index.ts";
import { createFeed } from "../../src/business/modules/feed/index.ts";
import { createHistoryService } from "../../src/business/service/history.ts";
import { createLiveService } from "../../src/business/service/live.ts";
import { createStatusService } from "../../src/business/service/status.ts";
import { createServer } from "../../src/controller/server.ts";
import type { FeedStore } from "../../src/data/feed-store.ts";
import type { PositionProvider } from "../../src/data/position-provider.ts";
import { createSimulated } from "../../src/data/providers/simulated.ts";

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
    ping?: () => Promise<boolean>;
    warn?: (problem: unknown, message: string) => void;
  } = {},
) {
  const { provider = createSimulated({ count: 50 }), store = emptyStore, ping = async () => true } = options;
  const airspace = createAirspace();
  const history = createHistoryService({
    source: provider.name,
    airspace,
    store,
    warn: options.warn ?? (() => {}),
  });
  const feed = createFeed({
    provider,
    onPoll: (result) => void history.record(result),
    memory: await history.restore(),
  });
  const server = createServer({
    status: createStatusService({ feed, database: { ping } }),
    live: createLiveService({ feed, airspace }),
  });
  server.addHook("onClose", async () => feed.stop());
  return server;
}
