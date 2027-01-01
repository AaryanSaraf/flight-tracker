import { statusSchema } from "@flight-tracker/contracts";
import { describe, expect, test } from "vitest";
import { createFeed } from "../src/business/modules/feed/index.ts";
import { createStatusService } from "../src/business/service/status.ts";
import { createServer } from "../src/controller/server.ts";

function serverWithDatabase(up: boolean, onPing = () => {}) {
  const database = {
    ping: async () => {
      onPing();
      return up;
    },
    close: async () => {},
  };
  return createServer({ status: createStatusService({ feed: createFeed(), database }) });
}

describe("GET /v1/status", () => {
  test.each([
    [true, "up"],
    [false, "down"],
  ] as const)("database reachable: %s, reports %s in the agreed shape", async (up, expected) => {
    const response = await serverWithDatabase(up).inject("/v1/status");
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const status = statusSchema.parse(response.json());
    expect(status.database).toBe(expected);
    expect(status.polling.secondsBetweenPolls).toBe(96);
  });
});

test("GET /health answers without touching the database", async () => {
  let pings = 0;
  const response = await serverWithDatabase(false, () => pings++).inject("/health");
  expect(response.json()).toEqual({ ok: true });
  expect(pings).toBe(0);
});
