import { flightTableSchema, readCallsigns } from "@flight-tracker/contracts";
import { createFlightBook, type FlightBook } from "./flight-book.ts";
import type { LiveFeed } from "./live-feed.ts";

const RETRY_MS = 5_000;
const GIVE_UP_MS = 30_000;

export type BookState = {
  book: FlightBook | null;
  /** The last attempt didn't work. It keeps trying. */
  failing: boolean;
};

export type BookLoader = {
  /** Returns a function that stops it. */
  start(): () => void;
  state(): BookState;
  subscribe(listener: () => void): () => void;
  /** While someone is searching or filtering, they also want to find those who have only just taken off. */
  keepFresh(wanted: boolean): void;
};

/**
 * Keeps the flight book. It is downloaded once the first aircraft are there, so it never delays them, and
 * after that only for those who use it: it stays useful for the versions after it.
 */
export function createBookLoader(
  feed: Pick<LiveFeed, "state" | "subscribe">,
  options: { fetch?: typeof fetch } = {},
): BookLoader {
  const request: typeof fetch = options.fetch ?? ((...args) => fetch(...args));
  let state: BookState = { book: null, failing: false };
  let fresh = false;
  let update = () => {};
  const listeners = new Set<() => void>();

  function set(next: BookState) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function load(signal: AbortSignal) {
    const { latest } = feed.state();
    if (!latest) return;
    const { version } = latest.live;
    const get = async (part: string) => {
      const response = await request(`/api/v1/snapshots/${version}/${part}`, { signal, priority: "low" });
      if (!response.ok) throw new Error(`${part} answered ${response.status}`);
      return response;
    };
    const [callsigns, table] = await Promise.all([
      get("callsigns").then(async (response) =>
        readCallsigns(await response.arrayBuffer(), latest.snapshot.count),
      ),
      get("flights").then(async (response) => flightTableSchema.parse(await response.json())),
    ]);
    signal.throwIfAborted();
    set({ book: createFlightBook(version, latest.snapshot, callsigns, table), failing: false });
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    keepFresh(wanted) {
      fresh = wanted;
      update();
    },
    start() {
      const stopped = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let busy = false;

      update = async () => {
        const newest = feed.state().latest?.live.version;
        const wanted = state.book ? fresh && newest !== state.book.version : newest !== undefined;
        if (busy || !wanted || stopped.signal.aborted) return;
        busy = true;
        clearTimeout(timer);
        try {
          await load(AbortSignal.any([stopped.signal, AbortSignal.timeout(GIVE_UP_MS)]));
        } catch {
          if (stopped.signal.aborted) return;
          // The browser's console already shows failed requests.
          set({ ...state, failing: true });
          timer = setTimeout(() => update(), RETRY_MS);
        } finally {
          busy = false;
        }
      };
      const unsubscribe = feed.subscribe(() => update());
      update();
      return () => {
        stopped.abort();
        clearTimeout(timer);
        unsubscribe();
        update = () => {};
      };
    },
  };
}
