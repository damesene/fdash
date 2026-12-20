import { defineConfig } from "vitest/config";
import { PERF_INCLUDE } from "./tooling/architecture/src/test-suites.ts";
import base from "./vitest.config.ts";

/**
 * Timing tests (`*.perf.test.ts`): run after the other tests, one file at a time, so their limits
 * measure fdash rather than contention with parallel test files. Limits are never loosened here.
 * The lists replace the base ones (`mergeConfig` would concatenate them).
 */
// The suites (Vitest projects) of the base config would replace the include list below.
const { projects: _suites, ...baseTest } = base.test ?? {};

export default defineConfig({
  ...base,
  test: {
    ...baseTest,
    include: [...PERF_INCLUDE],
    exclude: ["**/node_modules/**", "**/dist/**"],
    maxWorkers: 1,
    fileParallelism: false,
  },
});
