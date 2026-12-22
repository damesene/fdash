import type { Page } from "@playwright/test";

/** The frame count `waitFrames` keeps in the page (the e2e code has no DOM types). */
interface FrameCount {
  __e2eFrames?: number;
}

/**
 * Waits for `count` rendered frames of the page: what the browser does on its own between frames
 * (resize observers, its scrolling, a render the app scheduled) has run. The frames are real ones
 * (Playwright polls on its own `requestAnimationFrame`), not the page clock's, which the test
 * controls (docs/testing.md "Time and motion").
 */
export async function waitFrames(page: Page, count: number): Promise<void> {
  const start = Number(await page.evaluate(() => (globalThis as unknown as FrameCount).__e2eFrames ?? 0));
  await page.waitForFunction(
    (target: number) => {
      const view = globalThis as unknown as FrameCount;
      view.__e2eFrames = (view.__e2eFrames ?? 0) + 1;
      return view.__e2eFrames >= target;
    },
    start + count,
    { polling: "raf" },
  );
}
