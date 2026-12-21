import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The browser around the app: its address, Back and Forward (the mouse buttons and a phone's
 * system back do the same) and loading an address directly (brief 11.12).
 */
export class BrowserHistory {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /**
   * Loads `address` as a new page (a shared link, a bookmark of the browser) and waits for a list,
   * or for the error a folder that cannot be listed shows instead of it.
   */
  async open(address: string): Promise<void> {
    await this.#page.goto(address);
    await expect(this.#lists.or(this.#page.getByRole("alert"))).not.toHaveCount(0);
  }

  /** Loads the page again and waits for a list. */
  async reload(): Promise<void> {
    await this.#page.reload();
    await expect(this.#lists).not.toHaveCount(0);
  }

  async back(): Promise<void> {
    await this.#page.goBack({ waitUntil: "commit" });
  }

  async forward(): Promise<void> {
    await this.#page.goForward({ waitUntil: "commit" });
  }

  /** The address bar shows `address`: the page and its query, URL-encoded as the browser shows it. */
  async expectAddress(address: string): Promise<void> {
    await expect(this.#page).toHaveURL((url) => `${url.pathname}${url.search}` === address);
  }

  get #lists(): Locator {
    return this.#page.getByRole("listbox");
  }
}
