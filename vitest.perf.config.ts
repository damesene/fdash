import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * Timing tests (`*.perf.test.ts`): run after the other tests, one file at a time, so their limits
 * measure fdash rather than contention with parallel test files. Limits are never loosened here.
 * The lists replace the base ones (`mergeConfig` would concatenate them).
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["{apps,packages,plugins}/*/src/**/*.perf.test.{ts,tsx}", "tooling/*/src/**/*.perf.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    maxWorkers: 1,
    fileParallelism: false,
  },
});
