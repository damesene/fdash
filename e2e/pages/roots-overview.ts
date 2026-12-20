import type { Locator, Page } from "@playwright/test";

/** The list of configured roots. */
export class RootsOverview {
  readonly #list: Locator;

  constructor(page: Page) {
    this.#list = page.getByRole("list", { name: "Roots" });
  }

  /** Every root entry. */
  get entries(): Locator {
    return this.#list.getByRole("button");
  }

  /** The entry of one root, by its label. */
  root(label: string): Locator {
    return this.#list.getByRole("button", { name: new RegExp(`^${escapeRegExp(label)}\\b`) });
  }

  /** The entry of a read-only root (its accessible name ends with "read-only"). */
  readOnlyRoot(label: string): Locator {
    return this.#list.getByRole("button", { name: new RegExp(`^${escapeRegExp(label)}\\b.*read-only$`) });
  }

  async open(label: string): Promise<void> {
    await this.root(label).click();
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
