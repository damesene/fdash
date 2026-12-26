import { defineConfig, devices } from "@playwright/test";
import {
  CONFIG_DIR,
  E2E_PORT,
  PLUGIN_REPOSITORY,
  SMOKE_ROOT,
  WORK_ROOT,
} from "./e2e/fixtures/run-folders.ts";
import { SERVER_CORE } from "./e2e/fixtures/server-core.ts";

/** `pnpm test:e2e:parallel` builds once for all its parts and sets this. */
const BUILDS = process.env.FDASH_E2E_BUILT === "1" ? [] : ["pnpm build:e2e", SERVER_CORE.build];
/** Its result is empty or ends with `&&`. */
const BUILD = BUILDS.map((build) => `${build} && `).join("");

/** End-to-end tests in Chromium only: desktop and one Android profile (decisions-log, Q6). */
export default defineConfig({
  testDir: "e2e",
  outputDir: E2E_PORT === 18081 ? ".test-tmp/playwright" : `.test-tmp/playwright-${E2E_PORT}`,
  // Specs share one server and its roots, so one worker per machine; tests are independent, so CI
  // shards split them per test rather than per file.
  fullyParallel: true,
  workers: 1,
  reporter: "list",
  // UI language fixed to English (docs/testing.md rule 4). Reduced motion: no test waits for an
  // animation (with `e2e/fixtures/still-page.ts`, docs/testing.md "Time and motion").
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    trace: "retain-on-failure",
    locale: "en-US",
    reducedMotion: "reduce",
    // Playwright may not see requests of a page with a service worker; only the specs of the
    // installable app allow it (docs/testing.md "Service worker").
    serviceWorkers: "block",
  },
  projects: [
    // Specs named `desktop-*` drive the dual layout with mouse and keys, `mobile-*` the single
    // layout with real touch input; the others (smoke tests) run on both. `e2e/electron` drives the
    // desktop app (`playwright.electron.config.ts`).
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [/mobile-.*\.spec\.ts/, /electron\//],
    },
    {
      name: "android-chromium",
      use: { ...devices["Pixel 7"] },
      testIgnore: [/desktop-.*\.spec\.ts/, /electron\//],
    },
  ],
  webServer: {
    // The server is that of `SERVER_CORE`; its plugin processes run the built entry
    // (`apps/plugin-host/dist`), the built-in plugins their bundles. The supervisor starts it again after a controlled restart (exit code 75, brief 8.4).
    command: `node e2e/fixtures/make-e2e-root.mjs "${SMOKE_ROOT}" "${CONFIG_DIR}" "${WORK_ROOT}" && ${BUILD}node tooling/dev/src/supervise.ts ${SERVER_CORE.command}`,
    url: `http://127.0.0.1:${E2E_PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      FDASH_CONFIG: `${CONFIG_DIR}/fdash.toml`,
      FDASH_PORT: String(E2E_PORT),
      FDASH_ROOTS: `media=${SMOKE_ROOT},archive=${SMOKE_ROOT}:ro,work=${WORK_ROOT}:rw:windows`,
      FDASH_WEB_DIR: "apps/web/dist",
      FDASH_LOG_LEVEL: "warn",
      FDASH_TEST_PLUGIN_REPOSITORY: PLUGIN_REPOSITORY,
      ...SERVER_CORE.env,
    },
  },
});
