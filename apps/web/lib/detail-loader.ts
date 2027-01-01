/** Without a limit, a request lost while changing networks would never be tried again. */
const GIVE_UP_MS = 30_000;
const RETRY_MS = 5_000;
/** What leaves the view for a moment often comes straight back, and would have to be asked for again. */
const GRACE_MS = 200;

export type DetailLoader<Key> = {
  /**
   * Call it again whenever the view changes. Loads what is `needed` first and what will be needed `soon`
   * after that, each once, and cancels anything under way that has been neither for a moment.
   */
  want(needed: ReadonlySet<Key>, soon?: ReadonlySet<Key>): void;
  stop(): void;
};

type State =
  | { is: "loading"; request: AbortController; lastWanted: number }
  | { is: "loaded" }
  | { is: "failed"; at: number };

/**
 * Loads details for the part of the world in view. Everything stays once it is loaded, so this is for things
 * there is a limited number of.
 *
 * The first time something comes into view, the browser's performance timeline gets an entry called `name`
 * that says how long the visitor waited for it. 0 means that it was there in time.
 */
export function createDetailLoader<Key, Value>(options: {
  name: string;
  load: (key: Key, request: Pick<RequestInit, "signal" | "priority">) => Promise<Value>;
  onLoad: (key: Key, value: Value) => void;
}): DetailLoader<Key> {
  const { name, load, onLoad } = options;
  const states = new Map<Key, State>();
  /** When each thing came into view for the first time, until it is loaded or out of view again. */
  const waitingSince = new Map<Key, number>();
  const seen = new Set<Key>();

  function firstSight(key: Key) {
    seen.add(key);
    const start = performance.now();
    if (states.get(key)?.is === "loaded") performance.measure(name, { start, duration: 0 });
    else waitingSince.set(key, start);
  }

  function stopWaiting(key: Key) {
    const start = waitingSince.get(key);
    if (start === undefined) return;
    waitingSince.delete(key);
    performance.measure(name, { start, end: performance.now() });
  }

  async function start(key: Key, priority: RequestPriority) {
    const request = new AbortController();
    states.set(key, { is: "loading", request, lastWanted: performance.now() });
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(GIVE_UP_MS)]);
      const value = await load(key, { signal, priority });
      if (request.signal.aborted) return;
      onLoad(key, value);
      states.set(key, { is: "loaded" });
      stopWaiting(key);
    } catch {
      // The browser's console already shows failed requests, and details are never worth failing the page for.
      if (!request.signal.aborted) states.set(key, { is: "failed", at: performance.now() });
    }
  }

  function startUnlessBusy(key: Key, priority: RequestPriority) {
    const state = states.get(key);
    if (!state || (state.is === "failed" && performance.now() - state.at > RETRY_MS)) start(key, priority);
  }

  return {
    want(needed, soon = new Set()) {
      for (const [key, state] of states) {
        if (state.is !== "loading") continue;
        if (needed.has(key) || soon.has(key)) state.lastWanted = performance.now();
        if (performance.now() - state.lastWanted <= GRACE_MS) continue;
        state.request.abort();
        states.delete(key);
      }
      for (const key of waitingSince.keys()) if (!needed.has(key)) stopWaiting(key);
      for (const key of needed) {
        if (!seen.has(key)) firstSight(key);
        startUnlessBusy(key, "high");
      }
      for (const key of soon) if (!needed.has(key)) startUnlessBusy(key, "low");
    },

    stop() {
      for (const state of states.values()) if (state.is === "loading") state.request.abort();
      states.clear();
    },
  };
}
