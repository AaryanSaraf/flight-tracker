import { type Live, liveSchema, readSnapshot, type Snapshot } from "@flight-tracker/contracts";

/** Spreads visitors out, or every browser would ask in the same second. */
const MAX_RANDOM_MS = 3_000;
/** How far off our idea of the server's time can be. Asking too early gets the old picture again. */
const CLOCK_ERROR_MS = 500;
/** About what the API needs for a new picture when nobody was watching before. */
const MIN_WAIT_MS = 2_000;
const MAX_WAIT_MS = 60_000;
/** Without a limit, a request lost while changing networks could stop all later ones. */
const GIVE_UP_MS = 30_000;

export type FeedState = {
  /** The newest picture and where it came from. Null until the first one arrives. */
  latest: { live: Live; snapshot: Snapshot } | null;
  /** The API failed to answer twice in a row or more. It keeps trying. */
  failing: boolean;
};

export type LiveFeed = {
  /** Returns a function that stops it. */
  start(): () => void;
  state(): FeedState;
  subscribe(listener: () => void): () => void;
  /** Unix seconds by the server's clock. A laptop 30 s off would draw aircraft 7 km from where they are. */
  now(): number;
};

type Page = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/** When the server answered, by its own clock. `Age` is how long a cache has held the answer since. */
function serverTime(headers: Headers): number {
  // Date has no fractions, so on average it is half a second behind.
  return Date.parse(headers.get("date") ?? "") + CLOCK_ERROR_MS + 1_000 * Number(headers.get("age") ?? 0);
}

/**
 * Keeps the newest picture of the sky. Asks once per update, when the API says the next one is due, and not
 * at all while the tab is hidden, which also lets the API stop spending credits.
 */
export function createLiveFeed(options: { fetch?: typeof fetch; page?: () => Page } = {}): LiveFeed {
  const request: typeof fetch = options.fetch ?? ((...args) => fetch(...args));
  let state: FeedState = { latest: null, failing: false };
  let clockOffsetMs = 0;
  const listeners = new Set<() => void>();

  const now = () => (Date.now() + clockOffsetMs) / 1_000;

  function set(next: FeedState) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function get(path: string, init: RequestInit): Promise<Response> {
    const response = await request(`/api/v1/${path}`, init);
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response;
  }

  async function update(signal: AbortSignal): Promise<Live> {
    const askedAt = Date.now();
    const response = await get("live", { signal, cache: "no-store" });
    const offset = serverTime(response.headers) - (askedAt + Date.now()) / 2;
    if (Number.isFinite(offset)) clockOffsetMs = offset;
    const live = liveSchema.parse(await response.json());

    let snapshot = state.latest?.snapshot;
    if (!snapshot || live.version !== state.latest?.live.version) {
      const world = await get(`snapshots/${live.version}/world`, { signal });
      snapshot = readSnapshot(await world.arrayBuffer());
    }
    signal.throwIfAborted();
    set({ latest: { live, snapshot }, failing: false });
    return live;
  }

  function start() {
    const page = options.page?.() ?? document;
    const stopped = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dueAt = 0;
    let busy = false;
    let failures = 0;

    function schedule() {
      clearTimeout(timer);
      if (busy || page.hidden || stopped.signal.aborted) return;
      timer = setTimeout(run, Math.max(0, dueAt - Date.now()));
    }

    async function run() {
      busy = true;
      let wait: number;
      try {
        const live = await update(AbortSignal.any([stopped.signal, AbortSignal.timeout(GIVE_UP_MS)]));
        failures = 0;
        const untilNext = (live.nextUpdateAt - now()) * 1_000 + CLOCK_ERROR_MS;
        wait = Math.max(MIN_WAIT_MS, untilNext) + Math.random() * MAX_RANDOM_MS;
      } catch {
        if (stopped.signal.aborted) return;
        // The reason doesn't change what we do, and the browser's console already shows failed requests.
        wait = Math.min(MAX_WAIT_MS, MIN_WAIT_MS * 2 ** failures++);
        set({ ...state, failing: failures > 1 });
      }
      busy = false;
      dueAt = Date.now() + wait;
      schedule();
    }

    page.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      stopped.abort();
      clearTimeout(timer);
      page.removeEventListener("visibilitychange", schedule);
    };
  }

  return {
    start,
    now,
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
