import { type Live, liveSchema, readSnapshot, type Snapshot, spareSchema } from "@flight-tracker/contracts";

/** Spreads visitors out, or every browser would ask in the same second. */
const MAX_RANDOM_MS = 3_000;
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

/**
 * What the server's clock says now. `Age` is how long a cache has held the answer. The `Date` header would be
 * simpler, but some of Vercel's answers from a cache have the time of the answer there and some the current one.
 */
function serverTime(live: Live, headers: Headers): number {
  return 1_000 * (live.answeredAt + Number(headers.get("age") ?? 0));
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
    const answeredAt = (askedAt + Date.now()) / 2;
    const live = liveSchema.parse(await response.json());
    clockOffsetMs = serverTime(live, response.headers) - answeredAt;

    let snapshot = state.latest?.snapshot;
    if (!snapshot || live.version !== state.latest?.live.version) {
      const world = await get(`snapshots/${live.version}/world`, { signal });
      snapshot = readSnapshot(await world.arrayBuffer());
    }
    signal.throwIfAborted();
    set({ latest: { live, snapshot }, failing: false });
    return live;
  }

  /** An older picture, kept where it can be had without the database. Better than an empty globe. */
  async function showSpare(signal: AbortSignal) {
    try {
      const { live, world } = spareSchema.parse(await (await get("spare", { signal })).json());
      const snapshot = readSnapshot(Uint8Array.from(atob(world), (letter) => letter.charCodeAt(0)).buffer);
      if (!signal.aborted && !state.latest) set({ latest: { live, snapshot }, failing: true });
    } catch {
      // Then the globe stays empty, and the page already says that something is wrong.
    }
  }

  function start() {
    const page = options.page?.() ?? document;
    const stopped = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dueAt = 0;
    let busy = false;
    let failures = 0;
    /** How often in a row an update was due and there was nothing new. */
    let unchanged = 0;

    function schedule() {
      clearTimeout(timer);
      if (busy || page.hidden || stopped.signal.aborted) return;
      timer = setTimeout(run, Math.max(0, dueAt - Date.now()));
    }

    async function run() {
      busy = true;
      let wait: number;
      const before = state.latest?.live.version;
      const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(GIVE_UP_MS)]);
      try {
        const live = await update(signal);
        failures = 0;
        unchanged = live.version === before ? unchanged + 1 : 0;
        const untilNext = (live.nextUpdateAt - now()) * 1_000;
        // A new picture takes a moment. If it still isn't there, a cache may be answering for a server in
        // trouble, and asking often would only cost requests.
        const patience = Math.min(MAX_WAIT_MS, MIN_WAIT_MS * 2 ** Math.max(0, unchanged - 1));
        wait = Math.max(patience, untilNext) + Math.random() * MAX_RANDOM_MS;
      } catch {
        if (stopped.signal.aborted) return;
        // The reason doesn't change what we do, and the browser's console already shows failed requests.
        wait = Math.min(MAX_WAIT_MS, MIN_WAIT_MS * 2 ** failures++);
        set({ ...state, failing: failures > 1 });
        if (failures > 1 && !state.latest) await showSpare(stopped.signal);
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
