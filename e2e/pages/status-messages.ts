import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The app's message in the status line (owner decision 2026-12-21; they left the header): a live
 * region "Messages" in the right panel's status line on a desktop (after its count) and in the
 * phone's status line (in the count's place). An info goes after 5 s; an error stays until a press
 * on it opens the jobs list (and dismisses it) or, with a mouse, its X dismisses it.
 */
export class StatusMessages {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("status", { name: "Messages", exact: true });
  }

  /** The error itself, a button named by its text. */
  get error(): Locator {
    return this.region.getByRole("button", { name: /^(?!Dismiss the message$)/ });
  }

  /** The small X after an error (desktop). */
  get dismissButton(): Locator {
    return this.region.getByRole("button", { name: "Dismiss the message", exact: true });
  }

  /** An info shows (it goes after 5 s), e.g. "Reloaded /work/src" after a reload. */
  async expectInfo(text: string): Promise<void> {
    await expect(this.region).toHaveText(text);
  }

  /** No message shows (the line shows its count again). */
  async expectNone(timeout = 10_000): Promise<void> {
    await expect(this.region).toHaveText("", { timeout });
  }

  /** The header carries no messages any more. */
  async expectNoneInHeader(): Promise<void> {
    await expect(this.#page.getByRole("banner").getByRole("status")).toHaveCount(0);
  }
}
