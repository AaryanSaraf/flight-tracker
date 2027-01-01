import type { DirectoryFile } from "../../../data/directory.ts";
import type { DirectoryStore, TableName } from "../../../data/directory-store.ts";

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;
/** The largest takes about half a minute, and Vercel stops everything after 5. */
const GIVE_UP_MS = 4 * 60 * 1_000;

export type Refresh = {
  /** Downloads each file that has become too old. If that fails the old copy stays, until the next run. */
  run(): Promise<void>;
};

/** Keeps our copy of the directory fresh. Something else decides when, usually once a day. */
export function createRefresh(deps: {
  store: Pick<DirectoryStore, "importedAt" | "replace">;
  files: readonly DirectoryFile<TableName>[];
  warn: (problem: unknown, message: string) => void;
}): Refresh {
  const { store, files, warn } = deps;
  return {
    async run() {
      const timeout = AbortSignal.timeout(GIVE_UP_MS);
      // One after the other, because each fills a whole table.
      for (const file of files) {
        try {
          const importedAt = await store.importedAt(file.name);
          // Runs never start at quite the same time of day. An hour early is better than a day late.
          const tooOld = file.days * DAY_MS - HOUR_MS;
          if (importedAt !== null && Date.now() - importedAt < tooOld) continue;
          await store.replace(file, timeout);
        } catch (problem) {
          warn(problem, `The ${file.name} file could not be imported`);
        }
      }
    },
  };
}
