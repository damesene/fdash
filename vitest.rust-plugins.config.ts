import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * The tests of the built-in plugins in Rust (`pnpm test:rust-plugins`, docs/testing.md "Plugins in Rust"): their
 * components run in the core's executable. They are named `*.component.ts`, so no other suite runs them.
 */
// The suites (Vitest projects) of the base config would replace the include list below.
const { projects: _suites, ...baseTest } = base.test ?? {};

export default defineConfig({
  ...base,
  test: {
    ...baseTest,
    include: ["tooling/rust-plugins/tests/**/*.component.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
