// Makes what `vercel build` left in .vercel/output run outside Vercel. Its libraries are only listed there,
// and Vercel puts them in place when it goes online. CI uses this to start what was really built.
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const folder = ".vercel/output/services/api/functions/index.func";
const { filePathMap } = JSON.parse(readFileSync(join(folder, ".vc-config.json"), "utf8"));
for (const [to, from] of Object.entries(filePathMap)) {
  const target = join(folder, to);
  if (existsSync(target)) continue;
  mkdirSync(dirname(target), { recursive: true });
  cpSync(from, target, { recursive: true, verbatimSymlinks: true });
}
