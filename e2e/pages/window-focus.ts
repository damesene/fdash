import type { Page } from "@playwright/test";

/** The page's window as these scripts use it (the e2e code has no DOM types). */
interface FocusWindow {
  readonly document: { hasFocus?: () => boolean };
  readonly Event: new (type: string) => unknown;
  dispatchEvent(event: unknown): boolean;
}

/**
 * The fdash window losing the focus to another window and getting it back. The test browser has no
 * window system: its pages always have the focus and get no events when another one comes to the
 * front. So this reports what a browser reports then (`document.hasFocus()` and the window's
 * events), while the focus moving into a frame of the page and back is always the browser's own.
 */
export class WindowFocus {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Another window takes the focus. */
  async lose(): Promise<void> {
    await this.#page.evaluate(() => {
      const view = globalThis as unknown as FocusWindow;
      view.document.hasFocus = () => false;
      view.dispatchEvent(new view.Event("blur"));
    });
  }

  /** The user comes back. */
  async regain(): Promise<void> {
    await this.#page.evaluate(() => {
      const view = globalThis as unknown as FocusWindow;
      // The browser's own function again, from the prototype.
      delete view.document.hasFocus;
      view.dispatchEvent(new view.Event("focus"));
    });
  }
}
