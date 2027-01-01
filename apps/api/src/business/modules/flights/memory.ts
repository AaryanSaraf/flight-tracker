export type Memory<Value> = {
  /** What each key stands for. Null if that is known to be nothing. */
  recall(keys: Iterable<string>): Promise<Map<string, Value | null>>;
  /** Only from memory. Undefined if it was never asked. */
  peek(key: string): Value | null | undefined;
};

/**
 * Remembers what was found for one version until the next. Nearly every flight is in both, so only the few
 * new ones are looked up. If that fails, those are left out, and the next version asks for them again.
 */
export function createMemory<Value>(
  lookUp: (keys: string[]) => Promise<ReadonlyMap<string, Value>>,
): Memory<Value> {
  let known = new Map<string, Value | null>();

  return {
    peek: (key) => known.get(key),
    async recall(keys) {
      const before = known;
      const wanted = [...new Set(keys)];
      const unknown = wanted.filter((key) => !before.has(key));
      let found: ReadonlyMap<string, Value> | undefined;
      try {
        found = unknown.length > 0 ? await lookUp(unknown) : new Map();
      } catch (problem) {
        // With nothing to fall back on, "we don't know" would look like "there is nothing to know".
        if (before.size === 0) throw problem;
      }
      const now = new Map<string, Value | null>();
      for (const key of wanted) {
        const value = before.get(key) ?? found?.get(key);
        if (value !== undefined) now.set(key, value);
        else if (found || before.has(key)) now.set(key, null);
      }
      // Forgets everyone who has left, so it never holds more than one version.
      known = now;
      return now;
    },
  };
}
