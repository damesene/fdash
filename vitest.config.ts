import { availableParallelism } from "node:os";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";
import { TEST_SUITES } from "./tooling/architecture/src/test-suites.ts";
import { testWorkers } from "./tooling/architecture/src/test-workers.ts";

// Workspace packages export their TypeScript sources under the "@fdash-app/source" condition, so tests
// run against src/ without a build step.
const SOURCE_CONDITION = "@fdash-app/source";
const SHARED_ENVIRONMENT_GUARD = "./tooling/architecture/src/shared-environment-guard.ts";

/**
 * One Vitest project per test suite (`tooling/architecture/src/test-suites.ts`, docs/testing.md "Test suites"): the
 * suites differ in what they need (nothing, a DOM, a disk, real processes), so CI runs each in its
 * own job and a local run can pick one with `pnpm test:<suite>`. Timing tests run separately and
 * serially (vitest.perf.config.ts).
 */
export default defineConfig({
  resolve: { conditions: [SOURCE_CONDITION, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "**/*.perf.test.{ts,tsx}"],
    environment: "node",
    // By the machine: 3 on a small one and in CI, more on a workstation.
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: how many workers run never changes a result.
    maxWorkers: testWorkers(availableParallelism(), process.env.FDASH_TEST_WORKERS),
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    projects: TEST_SUITES.map((suite) => ({
      extends: true,
      test: {
        name: suite.name,
        include: [...suite.include],
        exclude: [...suite.exclude],
        isolate: suite.isolate,
        setupFiles: suite.isolate ? [] : [SHARED_ENVIRONMENT_GUARD],
      },
    })),
  },
});
