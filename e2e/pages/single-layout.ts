import { expect, type Locator, type Page } from "@playwright/test";
import {
  DIRECTION_LOCK_DISTANCE_PX,
  EDGE_EXCLUSION_PX,
  LONG_PRESS_MS,
  PULL_TO_REFRESH_PX,
} from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { BookmarksList } from "./menus.ts";
import { SingleLayoutChecks } from "./single-layout-checks.ts";
import { Touch } from "./touch.ts";

/**
 * The single layout (brief 11.7): one tab strip for both panels, the shown tab's path bar and list
 * as paged views, the phantom pages, the bottom action bar. Gestures are real touch input.
 */
export class SingleLayout {
  readonly #page: Page;
  readonly touch: Touch;
  /** Geometry checks: touch targets, rows, header, path bar and the order of the parts. */
  readonly checks: SingleLayoutChecks;

  constructor(page: Page) {
    this.#page = page;
    this.touch = new Touch(page);
    this.checks = new SingleLayoutChecks(page);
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
    await this.swipeFromEdge("left", EDGE_EXCLUSION_PX / 2);
  }

  /**
   * A swipe across the page starting `offset` px from the left or right screen edge, towards the
   * other side. Inside {@link EDGE_EXCLUSION_PX} it belongs to the system.
   */
  async swipeFromEdge(edge: "left" | "right", offset: number): Promise<void> {
    const middle = await this.#listPoint(0.5, 0.5);
    const width = this.#page.viewportSize()?.width ?? 0;
    const x = edge === "left" ? offset : width - offset;
    await this.touch.swipe({ x, y: middle.y }, { x: edge === "left" ? x + 300 : x - 300, y: middle.y });
  }

  /**
   * A mostly vertical gesture with a sideways part (angle above 30 degrees from horizontal) that
   * on its own would turn the page.
   */
  async swipeDiagonallyUp(): Promise<void> {
    const from = await this.#listPoint(0.8, 0.85);
    await this.touch.swipe(from, { x: from.x - 160, y: from.y - 380 }, 300, 16);
  }

  /**
   * A 280 px swipe to the left and up at `degrees` from horizontal (the direction lock decides at
   * 30 degrees: flatter turns the page, steeper scrolls the list).
   */
  async swipeAtAngle(degrees: number): Promise<void> {
    const from = await this.#listPoint(0.85, 0.8);
    const radians = (degrees * Math.PI) / 180;
    const to = { x: from.x - 280 * Math.cos(radians), y: from.y - 280 * Math.sin(radians) };
    await this.touch.swipe(from, to, 300, 16);
  }

  /** Scrolls the shown list down by a vertical swipe. */
  async scrollListDown(): Promise<void> {
    const from = await this.#listPoint(0.5, 0.85);
    await this.touch.swipe(from, { x: from.x, y: from.y - 400 }, 300, 16);
  }

  /** Pulls the list down from its top by `distance` px (twice the threshold by default), and lets go. */
  async pullToRefresh(distance = PULL_TO_REFRESH_PX * 2): Promise<void> {
    const from = await this.#listPoint(0.5, 0.15);
    await this.touch.swipe(from, { x: from.x, y: from.y + distance }, 400, 16);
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

  /** Holds a finger on a row for `ms` (shorter than a long-press: a tap). */
  async holdRow(name: string, ms: number): Promise<void> {
    await this.touch.holdAt(await this.touch.pointOf(this.row(name)), ms);
  }

  /** A long-press on the list's empty space under its rows (the list is shorter than its tab). */
  async longPressBlankSpace(): Promise<void> {
    await this.expectSettled();
    const tab = this.main.getByRole("region", { name: /panel$/ });
    await this.touch.holdAt(await this.touch.pointOf(tab, 0.5, 0.95), LONG_PRESS_MS + 250);
  }

  /** A long-press on the strip's "+" (New tab) button. */
  async longPressNewTabButton(): Promise<void> {
    await this.touch.longPress(this.main.getByRole("button", { name: "New tab", exact: true }));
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
    await this.checks.expectNoHorizontalScroll(this.list);
  }

  /** A compact row: its name, then size and date on a second, lower line (brief 11.7 item 11). */
  async expectCompactRow(name: string): Promise<void> {
    await this.checks.expectCompactRow(this.row(name), name);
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

  /** The header's buttons (Upload, Jobs, Bookmarks, Settings). */
  get headerTargets(): Locator {
    return this.#page.getByRole("banner").getByRole("button");
  }

  /** The breadcrumbs, "Edit path" and the strip's "New tab" button. */
  get pathAndStripTargets(): Locator {
    return this.pathBar
      .getByRole("button")
      .or(this.main.getByRole("button", { name: "Edit path" }))
      .or(this.main.getByRole("button", { name: "New tab", exact: true }));
  }
}
