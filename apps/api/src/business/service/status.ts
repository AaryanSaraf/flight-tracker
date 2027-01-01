import type { Status } from "@flight-tracker/contracts";
import type { Database } from "../../data/database.ts";
import type { Feed } from "../modules/feed/index.ts";

export type StatusService = { read(): Promise<Status> };

export function createStatusService(deps: { feed: Feed; database: Pick<Database, "ping"> }): StatusService {
  return {
    async read() {
      return {
        database: (await deps.database.ping()) ? "up" : "down",
        polling: deps.feed.sustainedPolling(),
      };
    },
  };
}
