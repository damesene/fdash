import { type APIRequestContext, test as base } from "@playwright/test";
import { clearJobs, clearUserData, resetSettings, resetWorkRoot } from "./work-root.ts";

/**
 * Every spec imports `test` and `expect` from here. The automatic `cleanState` fixture runs before
 * every test, whatever ran before it (tests are spread over workers and CI shards per test): it
 * removes jobs and clipboard drafts, tab sets and bookmarks, gives the work root its known
 * contents and puts the stored settings back to their defaults. A test that changes any of them
 * needs no restore of its own (docs/testing.md).
 */
export const test = base.extend<{ cleanState: undefined }>({
  cleanState: [
    async ({ request }: { request: APIRequestContext }, use: (value: undefined) => Promise<void>) => {
      await clearJobs(request);
      await clearUserData(request);
      await resetSettings(request);
      resetWorkRoot();
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
