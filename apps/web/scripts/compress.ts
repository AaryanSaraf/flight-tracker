// Leaves a smaller copy beside each file of the built page. `pnpm build` runs it. Done once here, so it can take
// its time: the strongest setting is too slow for answering a visitor.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress } from "node:zlib";

/** Smaller files fit in one packet either way. */
const SMALLEST_BYTES = 1_024;
/** Already compressed files hardly shrink, and unpacking them for nothing costs the visitor time. */
const WORTH_IT = 0.95;

const folder = fileURLToPath(new URL("../out", import.meta.url));
const compress = promisify(brotliCompress);
let [before, after] = [0, 0];
await Promise.all(
  readdirSync(folder, { recursive: true, withFileTypes: true }).map(async (entry) => {
    if (!entry.isFile()) return;
    const path = join(entry.parentPath, entry.name);
    const content = readFileSync(path);
    if (content.length < SMALLEST_BYTES) return;
    const small = await compress(content);
    if (small.length > WORTH_IT * content.length) return;
    writeFileSync(`${path}.br`, small);
    before += content.length;
    after += small.length;
  }),
);
console.log(`Compressed ${Math.round(before / 1_024)} KB to ${Math.round(after / 1_024)} KB`);
