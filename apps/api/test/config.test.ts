import { expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";

test("works with no environment at all", () => {
  expect(loadConfig({})).toMatchObject({ HOST: "127.0.0.1", PORT: 4000 });
});

test("spends no real credits unless asked to", () => {
  expect(loadConfig({}).POSITION_PROVIDER).toBe("simulated");
});

test("needs both credentials for OpenSky, and never repeats them", () => {
  const env = { POSITION_PROVIDER: "opensky", OPENSKY_CLIENT_ID: "my-id", OPENSKY_CLIENT_SECRET: "" };
  expect(() => loadConfig(env)).toThrow(/OPENSKY_CLIENT_SECRET/);
  expect(() => loadConfig(env)).not.toThrow(/my-id/);
  expect(loadConfig({ ...env, OPENSKY_CLIENT_SECRET: "x" }).POSITION_PROVIDER).toBe("opensky");
});

test("names the setting that is wrong", () => {
  expect(() => loadConfig({ PORT: "seventy" })).toThrow(/PORT/);
});
