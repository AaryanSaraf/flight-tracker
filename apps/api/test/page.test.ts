import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestApi } from "./support/api.ts";

const folder = mkdtempSync(join(tmpdir(), "page-"));
const FILES = {
  "index.html": "<h1>Globe</h1>",
  "404.html": "<h1>Nothing here</h1>",
  "_next/static/chunks/app.js": "start()",
  "_next/static/chunks/app.js.br": "small",
  "land/1/2.bin": "dots",
};
beforeAll(() => {
  for (const [name, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
});
afterAll(() => rmSync(folder, { recursive: true }));

test("one address serves the page and, under /api, the data", async () => {
  const server = createTestApi({ page: folder });
  const page = await server.inject("/");
  expect([page.statusCode, page.body]).toEqual([200, "<h1>Globe</h1>"]);
  expect(page.headers["content-type"]).toContain("text/html");
  expect(page.headers["cache-control"], "a new version is seen at once").toContain("max-age=0");
  await expect.poll(async () => (await server.inject("/api/v1/live")).statusCode).toBe(200);
  const [viaPage, same] = await Promise.all([server.inject("/api/v1/live"), server.inject("/v1/live")]);
  expect(viaPage.json().version).toBe(same.json().version);
});

test("files whose name changes with their content are kept for ever, and sent small where possible", async () => {
  const server = createTestApi({ page: folder });
  for (const url of ["/_next/static/chunks/app.js", "/land/1/2.bin"]) {
    expect((await server.inject(url)).headers["cache-control"], url).toBe(
      "public, max-age=31536000, immutable",
    );
  }
  const url = "/_next/static/chunks/app.js";
  const small = await server.inject({ url, headers: { "accept-encoding": "gzip, br" } });
  expect([small.body, small.headers["content-encoding"]]).toEqual(["small", "br"]);
  expect(small.headers["content-type"]).toContain("javascript");
  expect(String(small.headers.vary).toLowerCase()).toContain("accept-encoding");
  expect((await server.inject(url)).body).toBe("start()");
});

test("an unknown address gets a page, and unknown data a message", async () => {
  const server = createTestApi({ page: folder });
  const page = await server.inject("/typo");
  expect([page.statusCode, page.body]).toEqual([404, "<h1>Nothing here</h1>"]);
  const data = await server.inject("/api/v1/typo");
  expect([data.statusCode, data.headers["cache-control"]]).toEqual([404, "no-store"]);
  expect(data.json()).toEqual({ message: "There is nothing at this address" });
});

test("doesn't start with a page that isn't there", () => {
  expect(() => createTestApi({ page: join(folder, "land") })).toThrow("index.html");
});
