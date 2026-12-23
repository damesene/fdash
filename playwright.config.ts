import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/** The server's port; `FDASH_E2E_PORT` moves it when 18081 is taken (another checkout, a preview). */
const PORT = Number(process.env.FDASH_E2E_PORT ?? 18081);
const smokeRoot = resolve(".test-tmp/e2e-root");
/** A writable root for the job flows; each spec of them resets its contents. */
const workRoot = resolve(".test-tmp/e2e-work");
/** Configuration folder: user settings are stored here and wiped before every run. */
const configDir = resolve(".test-tmp/e2e-config");

/** End-to-end tests in Chromium only: desktop and one Android profile (decisions-log, Q6). */
export default defineConfig({
  testDir: "e2e",
  outputDir: ".test-tmp/playwright",
  // Specs share one server and its roots, so one worker per machine; tests are independent, so CI
  // shards split them per test rather than per file.
  fullyParallel: true,
  workers: 1,
  reporter: "list",
  // UI language fixed to English (docs/testing.md rule 4). Reduced motion: no test waits for an
  // animation (with `e2e/fixtures/still-page.ts`, docs/testing.md "Time and motion").
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    locale: "en-US",
    reducedMotion: "reduce",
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
    // The server runs from source; its workers and plugin processes run the built entries
    // (`apps/worker/dist`, `apps/plugin-host/dist`), the built-in plugins their bundles. The
    // supervisor starts it again after a controlled restart (exit code 75, brief 8.4).
    command: `node e2e/fixtures/make-e2e-root.mjs ${smokeRoot} ${configDir} ${workRoot} && pnpm --filter @fdash-app/web build && pnpm --filter @fdash-app/plugin-checksum build && pnpm --filter @fdash-app/plugin-archive-zip build && pnpm --filter @fdash-app/plugin-text-viewer build && pnpm --filter @fdash-app/plugin-image-viewer build && pnpm --filter @fdash-app/plugin-pdf-viewer build && pnpm --filter @fdash-app/plugin-renditions build && pnpm exec tsc -b apps/worker apps/plugin-host && node --conditions=@fdash-app/source apps/server/src/dev/supervise.ts -- node --conditions=@fdash-app/source apps/server/src/main.ts`,
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      FDASH_CONFIG: `${configDir}/fdash.yaml`,
      FDASH_PORT: String(PORT),
      FDASH_ROOTS: `media=${smokeRoot},archive=${smokeRoot}:ro,work=${workRoot}:rw:windows`,
      FDASH_WEB_DIR: "apps/web/dist",
      FDASH_LOG_LEVEL: "warn",
    },
  },
});
