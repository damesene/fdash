import { expect, type Locator, type Page } from "@playwright/test";

/** The clipboard bar: pending drafts, each with Paste and Clear (brief 11.5). */
export class ClipboardBar {
  readonly #page: Page;
  readonly bar: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.bar = page.getByRole("region", { name: "Clipboard" });
  }

  /** Every button of the bar (Paste and Clear of each draft). */
  get buttons(): Locator {
    return this.bar.getByRole("button");
  }

  /** A draft by what it holds, e.g. "Copy: a.txt, b.txt". */
  draft(title: string): Locator {
    return this.bar.getByRole("group", { name: title, exact: true });
  }

  /** The drafts shown, newest first, by what they hold. */
  async expectDrafts(titles: readonly string[]): Promise<void> {
    if (titles.length === 0) {
      await expect(this.bar).toBeHidden();
      return;
    }
    await expect(this.bar.getByRole("group")).toHaveCount(titles.length);
    for (const title of titles) await expect(this.draft(title)).toBeVisible();
  }

  async paste(title: string): Promise<void> {
    await this.draft(title).getByRole("button", { name: "Paste" }).click();
  }

  async clear(title: string): Promise<void> {
    await this.draft(title).getByRole("button", { name: "Clear" }).click();
  }

  /** The question "New clipboard" or "Add to existing" when copying while a draft exists. */
  get choice(): Locator {
    return this.#page.getByRole("dialog", { name: "Clipboard" });
  }

  async choose(answer: "New clipboard" | "Add to existing"): Promise<void> {
    await this.choice.getByRole("button", { name: answer }).click();
  }
}
