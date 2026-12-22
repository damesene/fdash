import { expect, type Locator, type Page } from "@playwright/test";
import {
  DIRECTION_LOCK_DISTANCE_PX,
  LONG_PRESS_MS,
} from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { PlacesDrawer } from "./places-drawer.ts";
import { SingleLayoutChecks } from "./single-layout-checks.ts";
import { SinglePager } from "./single-pager.ts";
import { expectTabsStayWhenSwitching } from "./tab-edges.ts";
import { TabLooks } from "./tab-looks.ts";

/**
 * The single layout (brief 11.7): one tab strip for both panels (in the header after the app menu,
 * owner decision 2026-12-21), the shown tab's path bar and list as paged views, the phantom "New
 * tab" page, the bottom action bar and the places drawer over them (`PlacesDrawer`). Gestures are real touch input; the gestures on the pages themselves
 * (paging, pull to refresh) are `SinglePager`'s.
 */
export class SingleLayout extends SinglePager {
  /** Geometry checks: touch targets, rows, header, path bar and the order of the parts. */
  readonly checks: SingleLayoutChecks;
  /** The places drawer ("Bookmarks") that slides over everything below the header. */
  readonly places: PlacesDrawer;

  constructor(page: Page) {
    super(page);
    this.checks = new SingleLayoutChecks(page);
    this.places = new PlacesDrawer(page, this.touch, this.activeTab);
  }

  get strip(): Locator {
    return this.page.getByRole("tablist", { name: "Tabs", exact: true });
  }

  /** How the strip's tabs look: icons, the shown tab's close button, long names. */
  get tabLooks(): TabLooks {
    return new TabLooks(this.strip, (target) => this.touch.tap(target));
  }

  get tabs(): Locator {
    return this.strip.getByRole("tab");
  }

  /**
   * The tabs' accessible names in order. A tab may show an icon instead of its name (the roots
   * overview's drive), so its text is not its name.
   */
  async expectTabNames(names: readonly string[]): Promise<void> {
    await expect
      .poll(async () => Promise.all((await this.tabs.all()).map((tab) => tab.getAttribute("aria-label"))))
      .toEqual(names);
  }

  tab(name: string): Locator {
    return this.strip.getByRole("tab", { name, exact: true });
  }

  /** A tab's close button (only a tab that can be closed has one). */
  closeTabButton(name: string): Locator {
    return this.strip.getByRole("button", { name: `Close ${name}`, exact: true });
  }

  get activeTab(): Locator {
    return this.strip.getByRole("tab", { selected: true });
  }

  /**
   * The tab `name` is the shown one and stays so for a while: no other tab was shown on the way
   * and none takes its place later (a page that leaves goes straight back to its tab).
   */
  async expectShownTabStays(name: string): Promise<void> {
    await this.expectSettled();
    // The selected tab's name sampled every 16 ms for 1.5 s, recorded in the page.
    type Strip = { querySelector(selector: string): { getAttribute(name: string): string | null } | null };
    const seen = await this.strip.evaluate(
      (strip: Strip) =>
        new Promise<string[]>((resolve) => {
          const selected = '[role="tab"][aria-selected="true"]';
          const names = new Set<string>();
          const end = Date.now() + 1500;
          const sample = () => {
            names.add(strip.querySelector(selected)?.getAttribute("aria-label") ?? "");
            if (Date.now() < end) setTimeout(sample, 16);
            else resolve([...names]);
          };
          sample();
        }),
    );
    expect(seen).toEqual([name]);
  }

  /** The selected tab is the strip's tab at `index` (from 0), for tabs that share a name. */
  async expectActiveTabAt(index: number): Promise<void> {
    type Tab = { getAttribute(name: string): string | null };
    await expect
      .poll(async () =>
        (
          await this.tabs.evaluateAll((tabs: Tab[]) => tabs.map((tab) => tab.getAttribute("aria-selected")))
        ).indexOf("true"),
      )
      .toBe(index);
  }

  /** Tapping the tab `name` makes it active without moving or resizing any tab. */
  async expectTabsStayWhenTapping(name: string): Promise<void> {
    await expectTabsStayWhenSwitching(this.tabs, this.activeTab, () => this.tapTab(name));
  }

  /**
   * Neither the shown list nor any of its rows draws a frame or a cursor outline (the keyboard's
   * cursor belongs to a fine pointer only).
   */
  async expectNoKeyboardFrames(): Promise<void> {
    await this.expectNoListFrame();
    await expect(this.allRows).not.toHaveCount(0);
    const rows = await this.allRows.all();
    for (const row of rows) await expect(row).toHaveCSS("outline-style", "none");
  }

  /** Every list rendered, hidden neighbours included. */
  get renderedLists(): Locator {
    return this.main.getByRole("listbox", { includeHidden: true });
  }

  /** Shows `path` (text form, e.g. `/work/src`) in the shown tab by typing it into the path bar. */
  async goTo(path: string): Promise<void> {
    await this.touch.tap(this.main.getByRole("button", { name: "Edit path" }));
    await this.pathField.fill(path);
    await this.pathField.press("Enter");
  }

  /** Opens a new tab with the strip's "+" button. */
  async newTab(): Promise<void> {
    await this.touch.tap(this.newTabTarget);
  }

  get pathBar(): Locator {
    return this.main.getByRole("navigation");
  }

  /** Opens a folder of the breadcrumb trail by tapping its crumb. */
  async tapCrumb(name: string): Promise<void> {
    await this.touch.tap(this.pathBar.getByRole("button", { name, exact: true }));
  }

  /** The crumbs of the trail, in order (the first is the roots overview), and the one shown. */
  async expectTrail(names: readonly string[], current: string): Promise<void> {
    await expect(this.pathBar.getByRole("button")).toHaveCount(names.length);
    const crumbs = await this.pathBar.getByRole("button").all();
    for (const [index, crumb] of crumbs.entries())
      await expect(crumb).toHaveAccessibleName(names[index] ?? "");
    await expect(this.pathBar.getByRole("button", { name: current, exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
  }

  /** Drags the breadcrumbs with a finger towards the right, to reveal the start of a long path. */
  async swipePathRight(): Promise<void> {
    const from = await this.touch.pointOf(this.pathBar, 0.2, 0.5);
    const to = await this.touch.pointOf(this.pathBar, 0.95, 0.5);
    await this.touch.swipe(from, to);
  }

  /** Whether a crumb is fully inside the breadcrumb row (not scrolled out of it). */
  async expectCrumbShown(name: string, shown: boolean): Promise<void> {
    await expect.poll(() => this.#crumbShown(name)).toBe(shown);
  }

  /** Swipes the breadcrumbs to the right until the crumb `name` shows (a few swipes at most). */
  async swipePathUntilShown(name: string): Promise<void> {
    for (let swipes = 0; swipes < 6 && !(await this.#crumbShown(name)); swipes += 1) {
      await this.swipePathRight();
    }
  }

  async #crumbShown(name: string): Promise<boolean> {
    const crumb = this.pathBar.getByRole("button", { name, exact: true });
    const [bar, box] = await Promise.all([this.pathBar.boundingBox(), crumb.boundingBox()]);
    if (bar === null || box === null) return false;
    return box.x >= bar.x - 1 && box.x + box.width <= bar.x + bar.width + 1;
  }

  get pathField(): Locator {
    return this.main.getByRole("textbox", { name: "Path" });
  }

  /** The error shown instead of the shown tab's list when its folder cannot be listed (its alert). */
  get listError(): Locator {
    return this.main.getByRole("alert");
  }

  /** The count of the status line (the shown tab's), under the list and the jobs row. */
  get status(): Locator {
    return this.page.getByRole("status", { name: /panel status$/ });
  }

  /** The phantom "+ New tab" page after the last tab. */
  get newTabPage(): Locator {
    return this.page.getByTestId("new-tab-page");
  }

  get actionBar(): Locator {
    return this.page.getByRole("toolbar", { name: "Actions" });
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

  /** Whether the action bar shows a command as an icon (else it is in More, or not offered now). */
  async expectActionShown(label: string, shown: boolean): Promise<void> {
    const button = this.actionBar.getByRole("button", { name: label, exact: true });
    if (shown) await expect(button).toBeVisible();
    else await expect(button).toHaveCount(0);
  }

  /** The action bar's first button (outside selection mode; in it, Done comes first). */
  async expectFirstAction(label: string): Promise<void> {
    await expect
      .poll(async () =>
        (
          await this.actionBar
            .getByRole("button")
            .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
              elements.map((element) => element.getAttribute("aria-label")),
            )
        ).at(0),
      )
      .toBe(label);
  }

  /** The action bar button's icon carries the plugin badge (a plugin's command, ADR-0026). */
  async expectActionPluginBadge(label: string): Promise<void> {
    const badge = this.actionBar
      .getByRole("button", { name: label, exact: true })
      .getByTestId("plugin-badge");
    await expect(badge).toBeVisible();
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

  async action(label: string): Promise<void> {
    await this.touch.tap(this.actionBar.getByRole("button", { name: label, exact: true }));
  }

  /** Clicks a button of the action bar with the mouse (a narrow desktop window). */
  async clickAction(label: string): Promise<void> {
    await this.actionBar.getByRole("button", { name: label, exact: true }).click();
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
    await this.touch.longPress(this.newTabTarget);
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
      this.page.getByRole("menu", { name: "Selection" }).getByRole("menuitem", { name: item }),
    );
  }

  /** The list never scrolls sideways: its content is no wider than the list. */
  async expectNoHorizontalScroll(): Promise<void> {
    await this.checks.expectNoHorizontalScroll(this.list);
  }

  /** A compact row: its name, then size and date on a second, lower line (brief 11.7 item 11). */
  async expectCompactRow(name: string): Promise<void> {
    await this.checks.expectCompactRow(this.row(name), name);
  }

  /** Every row is a touch target, the parent row too. */
  get rowTargets(): Locator {
    return this.allRows;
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

  /**
   * The header's buttons: the logo (app menu) and the tab strip's New tab. Not the shown tab's
   * close button: an icon embedded at the tab's end, its target grows over the tab's text and
   * stops at the tab's edge (owner decision 2026-12-21), checked by `TabLooks.expectCloseTarget`.
   */
  get headerTargets(): Locator {
    return this.page.getByRole("banner").getByRole("button", { name: /^(?!Close )/ });
  }

  /**
   * The breadcrumbs (the first is the leading `/`, named "Roots"), "Edit path", what modules add (the bookmark button),
   * the path menu and "New tab".
   */
  /**
   * The controls of the path row: the crumbs, Edit path, Go home, what modules add (the bookmark
   * button) and Path actions.
   */
  get pathRowTargets(): Locator {
    // The root crumb is tapped over its left half only (`checks.expectRootCrumbTarget`).
    return this.pathBar
      .getByRole("button", { name: /^(?!Roots$)/ })
      .or(this.main.getByRole("button", { name: "Edit path" }))
      .or(this.main.getByRole("button", { name: /^Go home/ }))
      .or(this.main.getByRole("button", { name: "Bookmarks", exact: true }))
      .or(this.main.getByRole("button", { name: "Path actions" }));
  }

  /** The tab strip's "New tab" button, in the header. */
  get newTabTarget(): Locator {
    return this.page.getByRole("banner").getByRole("button", { name: "New tab", exact: true });
  }

  /** Opens the path menu with the ⋮ button at the end of the breadcrumb row. */
  async openPathMenu(): Promise<void> {
    await this.touch.tap(this.main.getByRole("button", { name: "Path actions" }));
  }
}
