import type { Refresh } from "../modules/flights/index.ts";

/** Needs nothing but the one module. It is here because controllers only call services. */
export type RefreshService = Refresh;
