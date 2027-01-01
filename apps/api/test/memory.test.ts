import { expect, test } from "vitest";
import { createMemory } from "../src/business/modules/flights/memory.ts";

function setup() {
  const asked: string[][] = [];
  const state = { broken: false };
  const memory = createMemory(async (keys) => {
    asked.push(keys);
    if (state.broken) throw new Error("The database is down");
    return new Map(keys.filter((key) => key !== "nobody").map((key) => [key, key.toUpperCase()]));
  });
  return { memory, asked, state };
}

test("asks only about those it hasn't met, and forgets those who left", async () => {
  const { memory, asked } = setup();
  expect([...(await memory.recall(["a", "b", "a", "nobody"]))]).toEqual([
    ["a", "A"],
    ["b", "B"],
    ["nobody", null],
  ]);
  await memory.recall(["b", "nobody", "c"]);
  expect(asked).toEqual([["a", "b", "nobody"], ["c"]]);
  expect([memory.peek("a"), memory.peek("nobody"), memory.peek("c")]).toEqual([undefined, null, "C"]);
});

test("does without the new ones while it can't ask, and asks again later", async () => {
  const { memory, state } = setup();
  state.broken = true;
  await expect(memory.recall(["a"]), "nothing to fall back on").rejects.toThrow("down");
  state.broken = false;
  await memory.recall(["a", "nobody"]);
  state.broken = true;
  expect([...(await memory.recall(["a", "nobody", "b"]))]).toEqual([
    ["a", "A"],
    ["nobody", null],
  ]);
  state.broken = false;
  expect((await memory.recall(["a", "b"])).get("b")).toBe("B");
});
