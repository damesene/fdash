import type { PoolTimers } from "./worker-pool-options.ts";

/** The real timers and clock for the `ForkWorkerPool` (tests drive the pool with manual timers). */
export const SYSTEM_POOL_TIMERS: PoolTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  now: () => Date.now(),
};
