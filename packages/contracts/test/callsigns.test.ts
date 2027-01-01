import { expect, test } from "vitest";
import { encodeCallsigns, readCallsigns } from "../src/callsigns.ts";

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

test("gives every callsign 8 characters, so the GPU can find each one", () => {
  const bytes = encodeCallsigns(["UAE72V", "", "ABCDEFGHIJ"]);
  expect(text(bytes)).toBe("UAE72V          ABCDEFGH");
  expect(readCallsigns(bytes.buffer, 3)).toEqual(bytes);
});

test("leaves out characters that no aircraft can send", () => {
  expect(text(encodeCallsigns(["a€B-1\u0000"]))).toBe("  B 1   ");
});

test("refuses a file that doesn't match the aircraft", () => {
  expect(() => readCallsigns(new ArrayBuffer(16), 3)).toThrow(/3 aircraft/);
});
