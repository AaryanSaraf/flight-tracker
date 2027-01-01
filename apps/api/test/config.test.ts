import { expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";

test("works with no environment at all", () => {
  expect(loadConfig({})).toMatchObject({ HOST: "127.0.0.1", PORT: 4000 });
});

test("names the setting that is wrong", () => {
  expect(() => loadConfig({ PORT: "seventy" })).toThrow(/PORT/);
});
