import { type APIRequestContext, test as base, type Page } from "@playwright/test";
import { CspViolations } from "../pages/csp-violations.ts";
import { clearJobs, enablePlugins, resetPluginSettings, resetSettings, resetWorkRoot } from "./work-root.ts";

/**
 * Every spec imports `test` and `expect` from here. The automatic `cleanState` fixture runs before
 * every test, whatever ran before it (tests are spread over workers and CI shards per test): it
 * removes jobs and clipboard drafts, gives the work root its known contents, puts the stored
 * settings back to their defaults, enables the plugins a test disabled and resets the demo plugin's
 * settings. A test that changes any of them needs no restore of its own
 * (docs/testing.md). A feature module's per-user data is cleared by the module's own specs
 * (`clearBookmarks`, `clearTabSets`), so the fixture survives removing the module.
 *
 * The automatic `csp` fixture runs every test under the app's real Content-Security-Policy and
 * fails it when the page or any of its frames reports a violation (m6-plan item 9); a test that
 * provokes one on purpose calls `csp.forget()` after checking it.
 */
export const test = base.extend<{ cleanState: undefined; csp: CspViolations }>({
  cleanState: [
    async ({ request }: { request: APIRequestContext }, use: (value: undefined) => Promise<void>) => {
      await clearJobs(request);
      await resetSettings(request);
      await enablePlugins(request);
      await resetPluginSettings(request);
      resetWorkRoot();
      await use(undefined);
    },
    { auto: true },
  ],
  csp: [
    async ({ page }: { page: Page }, use: (value: CspViolations) => Promise<void>) => {
      const violations = await CspViolations.watch(page);
      await use(violations);
      await violations.expectNone();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
