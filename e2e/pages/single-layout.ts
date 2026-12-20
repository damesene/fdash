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

  /**
   * Neither the shown list nor any of its rows draws a frame (the keyboard's active-list frame and
   * cursor ring belong to a fine pointer only).
   */
  async expectNoKeyboardFrames(): Promise<void> {
    await expect(this.list).toHaveCSS("box-shadow", "none");
    const rows = await this.rows.all();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) await expect(row).toHaveCSS("box-shadow", "none");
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

  /** The accessible names of the action bar's buttons (icons named by their command), in order. */
  async expectActions(labels: readonly (string | RegExp)[]): Promise<void> {
    const buttons = this.actionBar.getByRole("button");
    await expect(buttons).toHaveCount(labels.length);
    const all = await buttons.all();
    for (const [index, label] of labels.entries()) {
      const button = all[index];
      if (button === undefined) throw new Error(`no action bar button ${index}`);
      await expect(button).toHaveAccessibleName(label);
    }
  }

  /** Whether an action bar button can be used now. */
  async expectActionEnabled(label: string, enabled: boolean): Promise<void> {
    const button = this.actionBar.getByRole("button", { name: label, exact: true });
    if (enabled) await expect(button).toBeEnabled();
    else await expect(button).toBeDisabled();
  }

  /** Selection mode's summary: `count` items of `size` selected (the selection menu's button). */
  async expectSelectionSummary(count: number, size: string): Promise<void> {
    await expect(
      this.actionBar.getByRole("button", { name: `${count} selected, ${size}: selection options` }),
    ).toBeVisible();
  }

  /** Opens the selection menu (Select all, Invert selection) from the selected count. */
  async openSelectionMenu(): Promise<void> {
    await this.touch.tap(this.actionBar.getByRole("button", { name: /selected, .*: selection options$/ }));
  }

  /** Ends selection mode with the Done button. */
  async done(): Promise<void> {
    await this.action("Done");
  }

  /** Taps a row's type icon: toggles its selection (owner decision 2026-12-20). */
  async tapRowIcon(name: string): Promise<void> {
    await this.touch.tap(this.row(name).getByTestId("row-icon"));
  }

  /** The pull-to-refresh spinner (decorative; its state is announced by a status). */
  get pullSpinner(): Locator {
    return this.#page.getByTestId("pull-spinner");
  }

  /** The spoken state of pull to refresh: "Pull down to refresh", "Release to refresh", "Refreshing". */
  get pullStatus(): Locator {
    return this.#page.getByRole("status", { name: "Pull to refresh" });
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

  /**
   * Drags the shown page halfway to the left, holds and lets go. Returns its left edge on every
   * frame after the release, how many distinct positions lay between the start and the end (a
   * glide has several, a jump none) and whether it only ever moved left.
   */
  async releaseHalfwayLeft(): Promise<{ positions: number[]; between: number; onlyForward: boolean }> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, 0.8, 0.5);
    const to = await this.touch.pointOf(page, 0.3, 0.5);
    await this.touch.press(from);
    await this.touch.moveTo(from, to, 300, 12);
    const positions = await this.touch.releaseWatching(to, page);
    await this.expectSettled();
    const first = positions[0] ?? 0;
    const last = positions[positions.length - 1] ?? 0;
    const between = new Set(positions.filter((x) => x < first - 1 && x > last + 1).map(Math.round)).size;
    const onlyForward = positions.every((x, i) => i === 0 || x <= (positions[i - 1] ?? x) + 0.5);
    return { positions, between, onlyForward };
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

  /**
   * Pulls the list down by `distance` px and holds the finger there; `release` lets go. Between
   * the two a test checks the spinner (armed or not).
   */
  async pullAndHold(distance: number): Promise<{ readonly release: () => Promise<void> }> {
    const from = await this.#listPoint(0.5, 0.15);
    const to = { x: from.x, y: from.y + distance };
    await this.touch.press(from);
    await this.touch.moveTo(from, to, 300, 12);
    return { release: () => this.touch.release(to) };
  }

  /** The spinner shows `phase` (`idle`, `pulling`, `armed`, `refreshing`) and the matching status. */
  async expectPull(phase: "idle" | "pulling" | "armed" | "refreshing"): Promise<void> {
    await expect(this.pullSpinner).toHaveAttribute("data-phase", phase);
    const spoken = {
      idle: "",
      pulling: "Pull down to refresh",
      armed: "Release to refresh",
      refreshing: "Refreshing",
    };
    await expect(this.pullStatus).toHaveText(spoken[phase]);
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

  /**
   * The rows fully in view, top to bottom, with their place in the folder (`aria-posinset`, from
   * 1). The list is virtual: only rows near the view exist.
   */
  async shownRows(): Promise<{ readonly name: string; readonly position: number }[]> {
    await expect(this.rows).not.toHaveCount(0);
    await this.expectSettled();
    const list = await this.list.boundingBox();
    if (list === null) throw new Error("The list is not shown");
    const shown = [];
    for (const row of await this.rows.all()) {
      const box = await row.boundingBox();
      if (box === null || box.y < list.y || box.y + box.height > list.y + list.height) continue;
      shown.push({
        name: (await row.getAttribute("aria-label")) ?? "",
        position: Number(await row.getAttribute("aria-posinset")),
      });
    }
    return shown.sort((a, b) => a.position - b.position);
  }

  /**
   * The row fully in view at `index` (negative: from the bottom), see {@link shownRows}.
   */
  async shownRow(index: number): Promise<{ readonly name: string; readonly position: number }> {
    const row = (await this.shownRows()).at(index);
    if (row === undefined) throw new Error(`no row ${index} in view`);
    return row;
  }

  /** `count` items are selected (the selection bar's summary; also when they are out of view). */
  async expectSelectedCount(count: number): Promise<void> {
    const formatted = count.toLocaleString("en-US");
    await expect(
      this.actionBar.getByRole("button", { name: new RegExp(`^${formatted} selected, `) }),
    ).toBeVisible();
  }

  /** Chooses an item of the selection menu ("Select all", "Invert selection"). */
  async chooseFromSelectionMenu(item: string): Promise<void> {
    await this.openSelectionMenu();
    await this.touch.tap(
      this.#page.getByRole("menu", { name: "Selection" }).getByRole("menuitem", { name: item }),
    );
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

  /** The type icons of the rows: each a target of its own (toggles the selection). */
  get rowIconTargets(): Locator {
    return this.rows.getByTestId("row-icon");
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

  /** The breadcrumbs (the first is the home icon), "Edit path", the path menu and "New tab". */
  get pathAndStripTargets(): Locator {
    return this.pathBar
      .getByRole("button")
      .or(this.main.getByRole("button", { name: "Edit path" }))
      .or(this.main.getByRole("button", { name: "Path actions" }))
      .or(this.main.getByRole("button", { name: "New tab", exact: true }));
  }

  /** Opens the path menu with the ⋮ button at the end of the breadcrumb row. */
  async openPathMenu(): Promise<void> {
    await this.touch.tap(this.main.getByRole("button", { name: "Path actions" }));
  }
}
