import { defineConfig } from "vitest/config";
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
    include: ["{apps,packages,plugins}/*/src/**/*.perf.test.{ts,tsx}", "tooling/*/src/**/*.perf.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    maxWorkers: 1,
    fileParallelism: false,
  },
});
