import type { Locator, Page } from "@playwright/test";
import { RootsOverview } from "./roots-overview.ts";

/**
 * Entry point of the page object layer. Specs talk only to page objects; when the UI changes (even
 * its framework, as long as it stays a web UI) only this folder changes (docs/testing.md).
 */
export class FdashApp {
  readonly #page: Page;
  readonly roots: RootsOverview;

  constructor(page: Page) {
    this.#page = page;
    this.roots = new RootsOverview(page);
  }

  async open(path = "/"): Promise<void> {
    await this.#page.goto(path);
  }

  /** The application shell, identified by its main heading. */
  get shell(): Locator {
    return this.#page.getByRole("heading", { name: "fdash", level: 1 });
  }
}
