"use client";

import { type Status, statusSchema } from "@flight-tracker/contracts";
import { useEffect, useState } from "react";

type State = { kind: "loading" } | { kind: "unreachable" } | { kind: "ready"; status: Status };

function describe(state: State): string {
  if (state.kind === "loading") return "Connecting…";
  if (state.kind === "unreachable") return "API unreachable";
  return `API connected, database ${state.status.database}`;
}

/** Phase 0 only: proves the browser, API, service and database are wired together. */
export function ApiStatus() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/status", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Status ${response.status}`);
        setState({ kind: "ready", status: statusSchema.parse(await response.json()) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: "unreachable" });
      });
    return () => controller.abort();
  }, []);

  return (
    <p role="status" className="text-sm text-stone-600">
      {describe(state)}
    </p>
  );
}
