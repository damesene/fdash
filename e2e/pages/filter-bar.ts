import { expect, type Locator, type Page, type Route } from "@playwright/test";

/** Listing requests a test holds back (a large folder still loading) and those the core filtered. */
export interface HeldListings {
  /** Listing requests with a `filter` the page sent. */
  readonly filtered: () => readonly string[];
  /** Lets the held unfiltered listings go on to the core. */
  readonly release: () => Promise<void>;
}

/**
 * Type to filter (owner decision 2026-12-21; the feature module `filter`): the input at the bottom
 * of a panel (above its status line; on a phone above the action bar) that typing in a file list
 * opens, and the listing requests it causes. `scope` is the panel's region, or the page for the
 * single layout, which shows one input.
 */
export class FilterBar {
  readonly #page: Page;
  readonly #scope: Locator | Page;

  constructor(page: Page, scope: Locator | Page = page) {
    this.#page = page;
    this.#scope = scope;
  }

  get input(): Locator {
    return this.#scope.getByRole("searchbox", { name: "Filter names" });
  }

  get closeButton(): Locator {
    return this.#scope.getByRole("button", { name: "Close filter" });
  }

  /**
   * Types `text` in the focused file list: the first character opens the input, which takes the
   * focus, and the rest is typed there (a space typed in the list would mark the cursor's row).
   */
  async typeInList(text: string): Promise<void> {
    await this.#page.keyboard.type(text.slice(0, 1));
    await expect(this.input).toBeFocused();
    await this.#page.keyboard.type(text.slice(1));
    await this.expectQuery(text);
  }

  async expectQuery(text: string): Promise<void> {
    await expect(this.input).toHaveValue(text);
  }

  /** Replaces the query in the input, as a user correcting it does. */
  async edit(text: string): Promise<void> {
    await this.input.fill(text);
  }

  async expectClosed(): Promise<void> {
    await expect(this.input).toHaveCount(0);
  }

  /**
   * Holds back every unfiltered listing of a folder whose path ends with `folder` until released,
   * and records the filtered ones, which go on: the client asks the core to filter while it does
   * not hold the whole listing.
   */
  async holdWholeListings(folder: string): Promise<HeldListings> {
    const held: Route[] = [];
    const filtered: string[] = [];
    const listing = (url: URL) =>
      /^\/api\/v1\/fs\/list(\/parts)?$/.test(url.pathname) &&
      (url.searchParams.get("path") ?? "").endsWith(folder);
    const route = async (route: Route) => {
      const url = new URL(route.request().url());
      const filter = url.searchParams.get("filter");
      if (filter === null) held.push(route);
      else {
        filtered.push(filter);
        await route.continue();
      }
    };
    await this.#page.route(listing, route);
    return {
      filtered: () => filtered,
      release: async () => {
        await this.#page.unroute(listing, route);
        for (const waiting of held.splice(0)) await waiting.continue().catch(() => undefined);
      },
    };
  }
}
