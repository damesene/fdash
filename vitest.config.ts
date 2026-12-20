import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// Workspace packages export their TypeScript sources under the "@fdash/source" condition, so tests
// run against src/ without a build step.
const SOURCE_CONDITION = "@fdash/source";

export default defineConfig({
  resolve: { conditions: [SOURCE_CONDITION, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
  test: {
    include: ["{apps,packages,plugins}/*/src/**/*.test.{ts,tsx}", "tooling/*/src/**/*.test.ts"],
    // Timing tests run separately and serially (vitest.perf.config.ts).
    exclude: ["**/node_modules/**", "**/dist/**", "**/*.perf.test.{ts,tsx}"],
    environment: "node",
    // The dev machine has 3 cores and 10 GB RAM shared with /tmp; keep parallelism modest.
    maxWorkers: 3,
    restoreMocks: true,
  },
});
