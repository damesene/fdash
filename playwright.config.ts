import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 18081;
const smokeRoot = resolve(".test-tmp/e2e-root");

/** End-to-end tests in Chromium only: desktop and one Android profile (decisions-log, Q6). */
export default defineConfig({
  testDir: "e2e",
  outputDir: ".test-tmp/playwright",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  // UI language fixed to English (docs/testing.md rule 4).
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure", locale: "en-US" },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "android-chromium", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `mkdir -p ${smokeRoot} && pnpm --filter @fdash/web build && node --conditions=@fdash/source apps/server/src/main.ts`,
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      FDASH_CONFIG: ".test-tmp/e2e-none.yaml",
      FDASH_PORT: String(PORT),
      FDASH_ROOTS: `media=${smokeRoot},archive=${smokeRoot}:ro`,
      FDASH_WEB_DIR: "apps/web/dist",
      FDASH_LOG_LEVEL: "warn",
    },
  },
});
