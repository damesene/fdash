import { expect, type Locator, type Page } from "@playwright/test";
import type { FilePanel } from "./file-panel.ts";
import type { CommandMenus } from "./menus.ts";
import type { SingleLayout } from "./single-layout.ts";

/** Where the bookmark button is drawn, in CSS pixels. */
interface ButtonBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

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
  async expectAtButton(button: ButtonBox): Promise<void> {
    const box = await this.menu.boundingBox();
    if (box === null) throw new Error("The hotlist is not shown");
    expect(Math.abs(box.y - (button.y + button.height))).toBeLessThan(16);
    // Aligned to the button's start, or shifted towards its end to stay inside its panel.
    expect(box.x).toBeLessThan(button.x + 24);
    expect(box.x + box.width).toBeGreaterThan(button.x + button.width - 24);
  }

  /**
   * Opens the hotlist and checks it lies sideways inside `region` (its panel, measured first: a
   * modal menu hides the page behind it from role queries).
   */
  async openInside(region: Locator, menus: CommandMenus): Promise<void> {
    const box = await region.boundingBox();
    if (box === null) throw new Error("The region is not shown");
    await this.open();
    await menus.expectInside("Bookmarks", box);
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
  async buttonBox(): Promise<ButtonBox> {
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
