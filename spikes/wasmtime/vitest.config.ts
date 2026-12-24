import { defineConfig } from "vitest/config";
import base from "../../vitest.config.ts";

/** The tests of the trial, which `pnpm check` does not run (README.md). */
const { projects: _suites, ...baseTest } = base.test ?? {};

// biome-ignore lint/style/noDefaultExport: Vitest reads its configuration from the default export.
export default defineConfig({
  ...base,
  test: { ...baseTest, include: ["spikes/wasmtime/tests/**/*.test.ts"] },
});
