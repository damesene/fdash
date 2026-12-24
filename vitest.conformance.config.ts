import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * The conformance suite (`pnpm test:conformance`, docs/testing.md "Conformance suite"): cases that start a
 * core and talk to it over the network. They are named `*.conformance.ts`, so no other suite runs them.
 */
// Which cases run: the command line says it (`--faults`).
const variable = "FDASH_CONFORMANCE_CASES";
const cases = process.env[variable] ?? "cases";
// The suites (Vitest projects) of the base config would replace the include list below.
const { projects: _suites, ...baseTest } = base.test ?? {};

export default defineConfig({
  ...base,
  test: {
    ...baseTest,
    include: [`tooling/conformance/src/${cases}/**/*.conformance.ts`],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // Each file starts a core of its own.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
