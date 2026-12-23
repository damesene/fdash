// The web part of the startup measurement (m6-plan item 8, docs/testing.md "Startup measurement"):
// the time from loading the app's address in a fresh Chromium context (empty cache, as on a first
// visit) to the frame that draws the first file of the folder in the address. The page itself takes
// the time (`performance.now()`, milliseconds since the navigation started), so the number has no
// round trip to this process in it.
import { chromium } from "@playwright/test";

const TIMEOUT_MS = 30_000;

/**
 * Runs in the page before its own scripts: records when the first row whose name starts with
 * `prefix` is drawn. By name, because the other panel's roots and the parent row `..` are rows of a
 * file list too and may be there before the folder's listing.
 */
function watchFirstFile(prefix) {
  const observer = new MutationObserver(() => {
    if (document.querySelector(`[role="listbox"] [role="option"][aria-label^="${prefix}"]`) === null) return;
    observer.disconnect();
    requestAnimationFrame(() => {
      window.fdashFirstFileMs = performance.now();
    });
  });
  observer.observe(document, { childList: true, subtree: true });
}

/**
 * Opens Chromium once; `measure(origin, folder, prefix)` loads the folder's address in a fresh
 * context and answers the milliseconds to its first drawn file (names starting with `prefix`).
 */
export async function openWebMeter() {
  const browser = await chromium.launch();
  return {
    async measure(origin, folder, prefix) {
      const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 } });
      try {
        await context.addInitScript(watchFirstFile, prefix);
        const page = await context.newPage();
        await page.goto(`${origin}/?path=${encodeURIComponent(folder)}`, { timeout: TIMEOUT_MS });
        const drawn = await page.waitForFunction(() => window.fdashFirstFileMs, undefined, {
          timeout: TIMEOUT_MS,
        });
        return await drawn.jsonValue();
      } finally {
        await context.close();
      }
    },
    close: () => browser.close(),
  };
}
