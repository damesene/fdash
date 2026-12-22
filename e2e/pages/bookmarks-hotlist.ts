import { expect, type Locator, type Page } from "@playwright/test";
import type { FilePanel } from "./file-panel.ts";
import type { SingleLayout } from "./single-layout.ts";

/**
 * The bookmark hotlist of a path row (owner decision 2026-12-20; the bookmarks module): the
 * bookmark button at the end of the row, filled while the tab's folder is bookmarked, opens a menu
 * "Bookmarks" (a popup at the button with a mouse, a bottom sheet on a phone) with the bookmarks,
 * then "Add current folder" or "Remove current folder", then "Manage bookmarks…".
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

  /** The bookmark button at the end of the path row. */
  get button(): Locator {
    return this.#scope.getByRole("button", { name: "Bookmarks", exact: true });
  }

  get menu(): Locator {
    return this.#page.getByRole("menu", { name: "Bookmarks", exact: true });
  }

  /** The button is filled, and says so, while the tab's folder is bookmarked. */
  async expectBookmarked(bookmarked: boolean): Promise<void> {
    const said = "This folder is bookmarked";
    if (bookmarked) await expect(this.button).toHaveAccessibleDescription(said);
    else await expect(this.button).not.toHaveAccessibleDescription(said);
  }

  /** Opens the hotlist with the button (a click, or a tap on a phone). */
  async open(): Promise<void> {
    if (this.#tap === undefined) await this.button.click();
    else await this.#tap(this.button);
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

  /** Opened with a mouse: a popup just below the button (measured before it opened), not a centred dialog. */
  async expectAtButton(button: {
    readonly x: number;
    readonly y: number;
    readonly height: number;
  }): Promise<void> {
    const box = await this.menu.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs((box?.y ?? 0) - (button.y + button.height))).toBeLessThan(16);
    expect(Math.abs((box?.x ?? 0) - button.x)).toBeLessThan(24);
  }

  /** Opened on a phone: a bottom sheet named "Bookmarks" docked to the bottom edge, holding the menu. */
  async expectSheet(): Promise<void> {
    const sheet = this.#page.getByRole("dialog", { name: "Bookmarks", exact: true });
    await expect(sheet.getByRole("menu", { name: "Bookmarks", exact: true })).toBeVisible();
    const box = await sheet.boundingBox();
    const height = this.#page.viewportSize()?.height ?? 0;
    expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - height)).toBeLessThan(2);
  }

  /** The button's box now (to check where the hotlist opens). */
  async buttonBox(): Promise<{ readonly x: number; readonly y: number; readonly height: number }> {
    const box = await this.button.boundingBox();
    if (box === null) throw new Error("The bookmark button is not shown");
    return box;
  }
}

/** The hotlist of a panel's path row (dual layout). */
export function panelHotlist(page: Page, panel: FilePanel): BookmarkHotlist {
  return new BookmarkHotlist(page, panel.region);
}

/** The hotlist of the shown tab's path row on a phone (a sheet, pressed with a finger). */
export function singleHotlist(page: Page, single: SingleLayout): BookmarkHotlist {
  return new BookmarkHotlist(page, single.main, (target) => single.touch.tap(target));
}
