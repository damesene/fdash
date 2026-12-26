import { type APIRequestContext, test as base, type Page } from "@playwright/test";
import { CspViolations } from "../pages/csp-violations.ts";
import { resetPluginSettings } from "./plugin-settings.ts";
import { prepareStillPage } from "./still-page.ts";
import { clearJobs, enablePlugins, resetSettings, resetWorkRoot } from "./work-root.ts";

/**
 * Every spec imports `test` and `expect` from here. The automatic `cleanState` fixture runs before
 * every test, whatever ran before it (tests are spread over workers and CI shards per test): it
 * removes jobs and clipboard drafts, gives the work root its known contents, puts the stored
 * settings back to their defaults, enables the plugins a test disabled and resets the settings of
 * the plugins. A test that changes any of them needs no restore of its own
 * (docs/testing.md). A feature module's per-user data is cleared by the module's own specs
 * (`clearBookmarks`, `clearTabSets`), so the fixture survives removing the module.
 *
 * The automatic `csp` fixture runs every test under the app's real Content-Security-Policy and
 * fails it when the page or any of its frames reports a violation (m6-plan item 9); a test that
 * provokes one on purpose calls `csp.forget()` after checking it.
 *
 * The automatic `stillPage` fixture turns animations off and puts the page's clock under the
 * test's control before the page opens anything, so no test waits for real time to pass
 * (docs/testing.md "Time and motion"). The option `realClock` leaves the clock alone for a spec
 * that measures real speed (`test.use({ realClock: true })`).
 */
export const test = base.extend<{
  cleanState: undefined;
  csp: CspViolations;
  realClock: boolean;
  stillPage: undefined;
}>({
  realClock: [false, { option: true }],
  stillPage: [
    async (
      { page, realClock }: { page: Page; realClock: boolean },
      use: (value: undefined) => Promise<void>,
    ) => {
      await prepareStillPage(page, realClock);
      await use(undefined);
    },
    { auto: true },
  ],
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
