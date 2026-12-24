import { defineConfig } from "@playwright/test";
import { rustPackage } from "./e2e/fixtures/desktop-app.ts";

// A packaged app to test instead of the repository's build (`e2e/fixtures/desktop-app.ts`).
const desktopExecutable = process.env.FDASH_DESKTOP_EXECUTABLE ?? "";
const isRustPackage = desktopExecutable !== "" && rustPackage(desktopExecutable) !== undefined;

/**
 * The desktop app's end-to-end test (`e2e/electron`, docs/testing.md "Desktop app"): Playwright
 * drives Electron itself, so there is no web server and no browser project. Needs `pnpm build`
 * and a display (`xvfb-run -a pnpm test:e2e:desktop` on a server).
 */
export default defineConfig({
  testDir: "e2e/electron",
  // Only a packaged app with the Rust core has a Node of its own.
  testIgnore: isRustPackage ? [] : ["**/desktop-package.spec.ts"],
  globalSetup: "./e2e/electron/build-core.ts",
  outputDir: ".test-tmp/playwright-electron",
  workers: 1,
  reporter: "list",
  timeout: 120_000,
  use: { trace: "retain-on-failure" },
  metadata: { desktopExecutable },
});
