import type { Page } from "@playwright/test";

/**
 * Test support only, never part of the app: with reduced motion (the suite's default, set in
 * `playwright.config.ts`), every transition and animation in every document of the page is off, so
 * a test never waits for one to run its course. A test that checks an animation's course turns
 * motion back on through `FdashApp.allowMotion()` (reduced motion off), which also lifts this
 * stylesheet: both depend on the one emulated media feature. The app's styling rules (Tailwind in
 * components, AGENTS.md "Styling") are not concerned: this is not app styling.
 */
const NO_MOTION_CSS = `@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}`;

/** Adds the stylesheet to every document the page loads, its frames included (CSP allows `<style>`). */
const NO_MOTION_SCRIPT = `(() => {
  const add = () => {
    const style = document.createElement("style");
    style.textContent = ${JSON.stringify(NO_MOTION_CSS)};
    document.documentElement.append(style);
  };
  if (document.documentElement !== null) add();
  else new MutationObserver((_, observer) => {
    if (document.documentElement === null) return;
    observer.disconnect();
    add();
  }).observe(document, { childList: true });
})()`;

/**
 * Prepares a page before it opens anything: animations off (see above) and, unless `realClock`,
 * the page's clock under the test's control (`page.clock.install`): time runs as usual until a page
 * object moves it on (`page.clock.runFor`) instead of waiting for a hold, a minimum duration or a
 * delay to pass (docs/testing.md "Time and motion").
 */
export async function prepareStillPage(page: Page, realClock: boolean): Promise<void> {
  await page.addInitScript(NO_MOTION_SCRIPT);
  if (!realClock) await page.clock.install();
}
