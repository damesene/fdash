import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The bookmark hotlist of a path row (owner decision 2026-12-20): the star at the end of the row,
 * filled while the tab's folder is bookmarked, opens a menu "Bookmarks" (a popup at the star with
 * a mouse, a bottom sheet on a phone) with the bookmarks, then "Add current folder" or "Remove
 * current folder", then "Manage bookmarks…".
 */
export class BookmarkHotlist {
  readonly #page: Page;
  readonly #scope: Locator;
  readonly #tap: ((target: Locator) => Promise<void>) | undefined;

  /** `scope` holds one path row (a panel, or the single layout's main area); `tap` presses with a finger. */
  constructor(page: Page, scope: Locator, tap?: (target: Locator) => Promise<void>) {
    this.#page = page;
    this.#scope = scope;
    this.#tap = tap;
  }

  /** The star at the end of the path row. */
  get star(): Locator {
    return this.#scope.getByRole("button", { name: "Bookmarks", exact: true });
  }

  get menu(): Locator {
    return this.#page.getByRole("menu", { name: "Bookmarks", exact: true });
  }

  /** The star is filled, and says so, while the tab's folder is bookmarked. */
  async expectStarred(starred: boolean): Promise<void> {
    const said = "This folder is bookmarked";
    if (starred) await expect(this.star).toHaveAccessibleDescription(said);
    else await expect(this.star).not.toHaveAccessibleDescription(said);
  }

  /** Opens the hotlist with the star (a click, or a tap on a phone). */
  async open(): Promise<void> {
    if (this.#tap === undefined) await this.star.click();
    else await this.#tap(this.star);
    await expect(this.menu).toBeVisible();
  }

  /** The names of the hotlist's items, in order (a bookmark is named by its path, `/work/dst`). */
  async expectItems(items: readonly string[]): Promise<void> {
    await expect
      .poll(() =>
        this.menu
          .getByRole("menuitem")
          .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          ),
      )
      .toEqual([...items]);
  }

  async choose(item: string): Promise<void> {
    const target = this.menu.getByRole("menuitem", { name: item, exact: true });
    if (this.#tap === undefined) await target.click();
    else await this.#tap(target);
    await expect(this.menu).toBeHidden();
  }

  /** Opened with a mouse: a popup just below the star (measured before it opened), not a centred dialog. */
  async expectAtStar(star: {
    readonly x: number;
    readonly y: number;
    readonly height: number;
  }): Promise<void> {
    const box = await this.menu.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs((box?.y ?? 0) - (star.y + star.height))).toBeLessThan(16);
    expect(Math.abs((box?.x ?? 0) - star.x)).toBeLessThan(24);
  }

  /** Opened on a phone: a bottom sheet named "Bookmarks" docked to the bottom edge, holding the menu. */
  async expectSheet(): Promise<void> {
    const sheet = this.#page.getByRole("dialog", { name: "Bookmarks", exact: true });
    await expect(sheet.getByRole("menu", { name: "Bookmarks", exact: true })).toBeVisible();
    const box = await sheet.boundingBox();
    const height = this.#page.viewportSize()?.height ?? 0;
    expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - height)).toBeLessThan(2);
  }

  /** The star's box now (to check where the hotlist opens). */
  async starBox(): Promise<{ readonly x: number; readonly y: number; readonly height: number }> {
    const box = await this.star.boundingBox();
    if (box === null) throw new Error("The star is not shown");
    return box;
  }
}
