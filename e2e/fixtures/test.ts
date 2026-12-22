import { type APIRequestContext, test as base } from "@playwright/test";
import { clearJobs, enablePlugins, resetPluginSettings, resetSettings, resetWorkRoot } from "./work-root.ts";

/**
 * Every spec imports `test` and `expect` from here. The automatic `cleanState` fixture runs before
 * every test, whatever ran before it (tests are spread over workers and CI shards per test): it
 * removes jobs and clipboard drafts, gives the work root its known contents, puts the stored
 * settings back to their defaults, enables the plugins a test disabled and resets the demo plugin's
 * settings. A test that changes any of them needs no restore of its own
 * (docs/testing.md). A feature module's per-user data is cleared by the module's own specs
 * (`clearBookmarks`, `clearTabSets`), so the fixture survives removing the module.
 */
export const test = base.extend<{ cleanState: undefined }>({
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
});

export { expect } from "@playwright/test";
