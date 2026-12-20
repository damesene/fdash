import { expect, type Locator, type Page } from "@playwright/test";
import {
  DIRECTION_LOCK_DISTANCE_PX,
  EDGE_EXCLUSION_PX,
  MIN_TOUCH_TARGET_PX,
  PULL_TO_REFRESH_PX,
} from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { BookmarksList } from "./menus.ts";
import { Touch } from "./touch.ts";

/**
 * The single layout (brief 11.7): one tab strip for both panels, the shown tab's path bar and list
 * as paged views, the phantom pages, the bottom action bar. Gestures are real touch input.
 */
export class SingleLayout {
  readonly #page: Page;
  readonly touch: Touch;

  constructor(page: Page) {
    this.#page = page;
    this.touch = new Touch(page);
  }

  get main(): Locator {
    return this.#page.getByRole("main");
  }

  get strip(): Locator {
    return this.#page.getByRole("tablist", { name: "Tabs", exact: true });
  }

  get tabs(): Locator {
    return this.strip.getByRole("tab");
  }

  tab(name: string): Locator {
    return this.strip.getByRole("tab", { name, exact: true });
  }

  get activeTab(): Locator {
    return this.strip.getByRole("tab", { selected: true });
  }

  /** The list of the shown tab (pages out of view are inert and hidden from it). */
  get list(): Locator {
    return this.main.getByRole("listbox");
  }

  /** Every list rendered, hidden neighbours included. */
  get renderedLists(): Locator {
    return this.main.getByRole("listbox", { includeHidden: true });
  }

  get rows(): Locator {
    return this.list.getByRole("option");
  }

  row(name: string): Locator {
    return this.list.getByRole("option", { name, exact: true });
  }

  get selectedRows(): Locator {
    return this.list.getByRole("option", { selected: true });
  }

  /** Shows `path` (text form, e.g. `work:/src`) in the shown tab by typing it into the path bar. */
  async goTo(path: string): Promise<void> {
    await this.touch.tap(this.main.getByRole("button", { name: "Edit path" }));
    await this.pathField.fill(path);
    await this.pathField.press("Enter");
  }

  /** Opens a new tab with the strip's "+" button. */
  async newTab(): Promise<void> {
    await this.touch.tap(this.main.getByRole("button", { name: "New tab", exact: true }));
  }

  /** Exactly these rows are selected. */
  async expectSelected(names: readonly string[]): Promise<void> {
    await expect(this.selectedRows).toHaveCount(names.length);
    for (const name of names) await expect(this.row(name)).toHaveAttribute("aria-selected", "true");
  }

  async expectFolder(folder: string): Promise<void> {
    await expect(this.list).toHaveAccessibleName(folder === "Roots" ? "Roots" : `Files in ${folder}`);
  }

  get pathBar(): Locator {
    return this.main.getByRole("navigation");
  }

  get pathField(): Locator {
    return this.main.getByRole("textbox", { name: "Path" });
  }

  /** The status line of the shown tab. */
  get status(): Locator {
    return this.main.getByRole("status", { name: /status$/ });
  }

  /** The phantom "+ New tab" page after the last tab. */
  get newTabPage(): Locator {
    return this.#page.getByTestId("new-tab-page");
  }

  /** The phantom "Bookmarks" page before the first tab. */
  get bookmarksPage(): BookmarksList {
    return new BookmarksList(this.main.getByRole("region", { name: "Bookmarks" }));
  }

  get actionBar(): Locator {
    return this.#page.getByRole("toolbar", { name: "Actions" });
  }

  /** The labels of the action bar's buttons, in order. */
  async expectActions(labels: readonly string[]): Promise<void> {
    await expect(this.actionBar.getByRole("button")).toHaveText([...labels]);
  }

  async action(label: string): Promise<void> {
    await this.touch.tap(this.actionBar.getByRole("button", { name: label, exact: true }));
  }

  /** While items are dragged: a tab as a drop target. */
  dropTarget(name: string): Locator {
    return this.#page
      .getByRole("list", { name: "Drop targets" })
      .getByRole("listitem", { name, exact: true });
  }

  /** A point inside the shown list at fractions of its width and height. */
  async #listPoint(fx: number, fy: number) {
    await this.expectSettled();
    return this.touch.pointOf(this.list, fx, fy);
  }

  /** The page in view: the shown tab's list, or the "Bookmarks" page. */
  get #shownPage(): Locator {
    return this.list.or(this.main.getByRole("region", { name: "Bookmarks" }));
  }

  /** Waits until the pages came to rest with one page exactly in view. */
  async expectSettled(): Promise<void> {
    await expect
      .poll(async () => {
        const box = (await this.#shownPage.count()) === 1 ? await this.#shownPage.boundingBox() : null;
        return box === null ? null : Math.round(box.x);
      })
      .toBe(0);
  }

  async #swipe(direction: "left" | "right"): Promise<void> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, direction === "left" ? 0.8 : 0.2, 0.5);
    const to = await this.touch.pointOf(page, direction === "left" ? 0.15 : 0.85, 0.5);
    await this.touch.swipe(from, to);
    await this.expectSettled();
  }

  /** Swipes the shown page to the left (towards the next tab). */
  async swipeLeft(): Promise<void> {
    await this.#swipe("left");
  }

  /** Swipes the shown page to the right (towards the previous tab). */
  async swipeRight(): Promise<void> {
    await this.#swipe("right");
  }

  /** A swipe starting inside the screen edge (the system back gesture's area). */
  async swipeFromLeftEdge(): Promise<void> {
    const middle = await this.#listPoint(0.5, 0.5);
    const start = { x: EDGE_EXCLUSION_PX / 2, y: middle.y };
    await this.touch.swipe(start, { x: start.x + 300, y: start.y });
  }

  /**
   * A mostly vertical gesture with a sideways part (angle above 30 degrees from horizontal) that
   * on its own would turn the page.
   */
  async swipeDiagonallyUp(): Promise<void> {
    const from = await this.#listPoint(0.8, 0.85);
    await this.touch.swipe(from, { x: from.x - 160, y: from.y - 380 }, 300, 16);
  }

  /** Pulls the list down from its top far enough to refresh, and lets go. */
  async pullToRefresh(): Promise<void> {
    const from = await this.#listPoint(0.5, 0.15);
    await this.touch.swipe(from, { x: from.x, y: from.y + PULL_TO_REFRESH_PX * 2 }, 400, 16);
  }

  /** A small movement that stays below the direction lock distance. */
  async wiggle(name: string): Promise<void> {
    const from = await this.touch.pointOf(this.row(name));
    await this.touch.swipe(from, { x: from.x + DIRECTION_LOCK_DISTANCE_PX - 4, y: from.y }, 60, 3);
  }

  async tapRow(name: string): Promise<void> {
    await this.touch.tap(this.row(name));
  }

  async longPressRow(name: string): Promise<void> {
    await this.touch.longPress(this.row(name));
  }

  async longPressTab(name: string): Promise<void> {
    await this.touch.longPress(this.tab(name));
  }

  async longPressPathBar(): Promise<void> {
    await this.touch.longPress(this.pathBar);
  }

  async tapTab(name: string): Promise<void> {
    await this.touch.tap(this.tab(name));
  }

  /** Drags the selection (by its row `name`) onto the tab `tab` of the drop target list. */
  async dragRowToTab(name: string, tab: string): Promise<void> {
    await this.touch.drag(this.row(name), () => this.dropTarget(tab));
  }

  /** How far the shown list is scrolled down. */
  async listScrollTop(): Promise<number> {
    return this.list.evaluate((element: { scrollTop: number }) => element.scrollTop);
  }

  /** The list never scrolls sideways: its content is no wider than the list. */
  async expectNoHorizontalScroll(): Promise<void> {
    const widths = await this.list.evaluate((element: { scrollWidth: number; clientWidth: number }) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  }

  /** Every element is at least 44 px wide and tall (brief 11.7 item 11). */
  async expectTouchTargets(targets: Locator): Promise<void> {
    for (const target of await targets.all()) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
    }
  }

  /** A compact row: its name, then size and date on a second, lower line (brief 11.7 item 11). */
  async expectCompactRow(name: string): Promise<void> {
    const row = this.row(name);
    await expect(row).toHaveAccessibleName(name);
    const lines = await row.evaluate(
      (element: { children: ArrayLike<{ getBoundingClientRect(): { top: number } }> }) =>
        Array.from(element.children, (child) => Math.round(child.getBoundingClientRect().top)),
    );
    expect(new Set(lines).size).toBe(2);
  }

  get rowTargets(): Locator {
    return this.rows;
  }

  get actionTargets(): Locator {
    return this.actionBar.getByRole("button");
  }

  get tabTargets(): Locator {
    return this.tabs;
  }
}
