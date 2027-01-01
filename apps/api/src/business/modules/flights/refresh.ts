import type { DirectoryFile } from "../../../data/directory.ts";
import type { DirectoryStore, TableName } from "../../../data/directory-store.ts";

const DAY_MS = 24 * 60 * 60 * 1_000;
const CHECK_EVERY_MS = 60 * 60 * 1_000;
/** The largest takes about half a minute. */
const GIVE_UP_MS = 10 * 60 * 1_000;

export type Refresh = { start(): void; stop(): Promise<void> };

/**
 * Keeps our copy of the directory fresh: each file again once it is too old, whoever is watching. If that
 * fails, the old copy stays, and it tries again an hour later.
 */
export function createRefresh(deps: {
  store: Pick<DirectoryStore, "importedAt" | "replace">;
  files: readonly DirectoryFile<TableName>[];
  warn: (problem: unknown, message: string) => void;
}): Refresh {
  const { store, files, warn } = deps;
  const stopped = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  let working: Promise<void> | undefined;

  async function check() {
    // One after the other, because each fills a whole table.
    for (const file of files) {
      if (stopped.signal.aborted) return;
      try {
        const importedAt = await store.importedAt(file.name);
        if (importedAt !== null && Date.now() - importedAt < file.days * DAY_MS) continue;
        await store.replace(file, AbortSignal.any([stopped.signal, AbortSignal.timeout(GIVE_UP_MS)]));
      } catch (problem) {
        if (!stopped.signal.aborted) warn(problem, `The ${file.name} file could not be imported`);
      }
    }
  }

  function run() {
    working ??= check().finally(() => {
      working = undefined;
    });
  }

  return {
    start() {
      run();
      timer = setInterval(run, CHECK_EVERY_MS);
    },
    async stop() {
      clearInterval(timer);
      stopped.abort();
      await working;
    },
  };
}
