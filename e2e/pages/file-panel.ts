import { expect, type Locator, type Page } from "@playwright/test";
import { expectRootCrumbJoins } from "./crumb-gap.ts";
import { FileRows } from "./file-rows.ts";
import { MouseDrag } from "./mouse-drag.ts";
import { expectTabsStayWhenSwitching } from "./tab-edges.ts";
import { TabLooks } from "./tab-looks.ts";

/**
 * One file panel ("Left panel" or "Right panel"): its tabs (in the header above it), path and file
 * list, and its status line, which sits under the jobs row with the other panel's (owner decisions
 * 2026-12-21).
 */
export class FilePanel extends FileRows {
  readonly #page: Page;
  readonly region: Locator;
  /** The panel's tab strip, in the header above the panel (owner decision 2026-12-21). */
  readonly tabStrip: Locator;
  /** The count of the panel's status line ("3 items"), named "Left panel status". */
  readonly status: Locator;
  /** How the panel's tabs look: icons, close buttons, long names, the accent. */
  readonly tabLooks: TabLooks;

  constructor(page: Page, side: "Left" | "Right") {
    super();
    this.#page = page;
    this.region = page.getByRole("region", { name: `${side} panel` });
    // The strip's scroll area: the tab list and, after it, New tab (m6-accessibility item 13).
    this.tabStrip = page
      .getByTestId("tab-strip-scroller")
      .filter({ has: page.getByRole("tablist", { name: `${side} panel tabs`, exact: true }) });
    this.status = page.getByRole("status", { name: `${side} panel status`, exact: true });
    this.tabLooks = new TabLooks(this.tabStrip);
  }

  /** The file list (or the roots overview) of the active tab. */
  get list(): Locator {
    return this.region.getByRole("listbox");
  }

  get listArea(): Locator {
    return this.region;
  }

  get tabs(): Locator {
    return this.tabStrip.getByRole("tab");
  }

  tab(name: string): Locator {
    return this.tabStrip.getByRole("tab", { name, exact: true });
  }

  /** Opens a tab's menu with a right-click on its header. */
  async openTabMenu(name: string): Promise<void> {
    await this.tab(name).click({ button: "right" });
  }

  /**
   * Drags the row `name` with the mouse onto `target` (a tab header or the other panel), moving in
   * steps like a hand does.
   */
  async dragRowTo(name: string, target: Locator): Promise<void> {
    const from = await this.row(name).boundingBox();
    const to = await target.boundingBox();
    if (from === null || to === null) throw new Error("Nothing to drag from or to");
    const mouse = this.#page.mouse;
    await mouse.move(from.x + from.width / 3, from.y + from.height / 2);
    await mouse.down();
    await mouse.move(from.x + from.width / 3 + 10, from.y + from.height / 2 + 10, { steps: 4 });
    await mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await mouse.up();
  }

  /** Starts dragging the row `name` with the mouse; the drag goes on until `drop()`. */
  async startDrag(name: string): Promise<MouseDrag> {
    return MouseDrag.start(this.#page, this.row(name));
  }

  /**
   * Drops files from the computer onto `target` (a row, the list, a tab): the browser's drag
   * events with a `DataTransfer` holding the files, at the middle of the target.
   */
  async dropFiles(
    target: Locator,
    files: readonly { name: string; content: string }[],
    whileOver: () => Promise<void> = async () => undefined,
  ): Promise<void> {
    const box = await target.boundingBox();
    if (box === null) throw new Error("Nothing to drop on");
    const point = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
    const dataTransfer = await this.#page.evaluateHandle(makeDataTransfer, files);
    await target.dispatchEvent("dragenter", { dataTransfer, ...point });
    await target.dispatchEvent("dragover", { dataTransfer, ...point });
    await whileOver();
    await target.dispatchEvent("drop", { dataTransfer, ...point });
  }

  /**
   * Drops files and folders from the disk (absolute paths) onto `target` the way the browser's own
   * drag does (CDP `Input.dispatchDragEvent`), so dropped folders are read as folder entries.
   */
  async dropFromDisk(target: Locator, paths: readonly string[]): Promise<void> {
    const box = await target.boundingBox();
    if (box === null) throw new Error("Nothing to drop on");
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const data = { items: [], files: [...paths], dragOperationsMask: 1 };
    const session = await this.#page.context().newCDPSession(this.#page);
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await session.send("Input.dispatchDragEvent", { type, ...point, data });
    }
    await session.detach();
  }

  /** Presses the mouse on the list's empty space under its rows and drags onto `target`. */
  async dragBlankSpaceTo(target: Locator): Promise<void> {
    const from = await this.list.boundingBox();
    const to = await target.boundingBox();
    if (from === null || to === null) throw new Error("Nothing to drag from or to");
    const mouse = this.#page.mouse;
    const start = { x: from.x + from.width / 3, y: from.y + from.height - 12 };
    await mouse.move(start.x, start.y);
    await mouse.down();
    await mouse.move(start.x + 10, start.y - 10, { steps: 4 });
    await mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await mouse.up();
  }

  get activeTab(): Locator {
    return this.tabStrip.getByRole("tab", { selected: true });
  }

  /**
   * The strip is a WAI-ARIA tab list: the tab `name` has keyboard focus, and the active tab is the
   * strip's only tab stop (the focused tab is one too while focus moves inside the strip).
   */
  async expectTabFocused(name: string): Promise<void> {
    await expect(this.tab(name)).toBeFocused();
    const tabIndexes = await Promise.all(
      (await this.tabStrip.getByRole("tab").all()).map((tab) => tab.getAttribute("tabindex")),
    );
    expect(tabIndexes.filter((value) => value === "0")).toHaveLength(1);
  }

  /** Clicking the tab `name` makes it active without moving or resizing any tab. */
  async expectTabsStayWhenClicking(name: string): Promise<void> {
    await expectTabsStayWhenSwitching(this.tabs, this.activeTab, () => this.tab(name).click());
  }

  /** Waits until the list is sorted by `column` (the pressed column header shows the direction). */
  async expectSortedBy(column: "Name" | "Ext" | "Size" | "Modified", dir: "asc" | "desc"): Promise<void> {
    await expect(
      this.region.getByRole("button", {
        name: `${column} ${dir === "asc" ? "▲" : "▼"}`,
        exact: true,
        pressed: true,
      }),
    ).toBeVisible();
  }

  /** Waits until the listing has arrived and is empty (the status line says so). */
  async expectEmptyFolder(): Promise<void> {
    await expect(this.status).toHaveText("This folder is empty.");
  }

  /** The breadcrumbs of the path bar ("Left panel path" or "Right panel path"). */
  get crumbs(): Locator {
    return this.region.getByRole("navigation", { name: /panel path$/ });
  }

  /** Every row of the list shows its file type icon (folders, files), in the details view too. */
  async expectRowIcons(names: readonly string[]): Promise<void> {
    for (const name of names) await expect(this.row(name).getByTestId("file-type-icon")).toBeVisible();
  }

  /** The height of the panel's active tab, in CSS pixels. */
  async activeTabHeight(): Promise<number> {
    const box = await this.activeTab.boundingBox();
    if (box === null) throw new Error("No active tab is shown");
    return box.height;
  }

  /** Puts the focus on a crumb of the path bar (keyboard tests of its menu). */
  async focusCrumb(name: string): Promise<void> {
    await this.crumbs.getByRole("button", { name, exact: true }).focus();
  }

  /** Opens a folder of the breadcrumb trail by clicking its crumb. */
  async clickCrumb(name: string): Promise<void> {
    await this.crumbs.getByRole("button", { name, exact: true }).click();
  }

  /** The crumbs of the trail, in order (the first is the roots overview), and the one shown. */
  async expectTrail(names: readonly string[], current: string): Promise<void> {
    await expect(this.crumbs.getByRole("button")).toHaveCount(names.length);
    const crumbs = await this.crumbs.getByRole("button").all();
    for (const [index, crumb] of crumbs.entries())
      await expect(crumb).toHaveAccessibleName(names[index] ?? "");
    await expect(this.crumbs.getByRole("button", { name: current, exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
  }

  /** The root crumb's `/` sits right before the crumb named `next`, with no gap of its own. */
  async expectRootCrumbJoins(next: string): Promise<void> {
    await expectRootCrumbJoins(this.crumbs, "Roots", next);
  }

  /** Whether a crumb lies fully inside the breadcrumb row (not scrolled out of it). */
  async expectCrumbShown(name: string, shown: boolean): Promise<void> {
    const crumb = this.crumbs.getByRole("button", { name, exact: true });
    await expect
      .poll(async () => {
        const [bar, box] = await Promise.all([this.crumbs.boundingBox(), crumb.boundingBox()]);
        if (bar === null || box === null) return false;
        return box.x >= bar.x - 1 && box.x + box.width <= bar.x + bar.width + 1;
      })
      .toBe(shown);
  }

  /** The text field of the path bar (shown after Alt+L or the edit button). */
  get pathField(): Locator {
    return this.region.getByRole("textbox", { name: "Path" });
  }

  /** The error shown instead of the file list when the folder cannot be listed (its alert). */
  get listError(): Locator {
    return this.region.getByRole("alert");
  }

  /** Names of the rendered rows, in order. */
  async rowNames(): Promise<string[]> {
    const names: string[] = [];
    for (const row of await this.rows.all()) names.push((await row.getAttribute("aria-label")) ?? "");
    return names;
  }

  /** Name of the row under the cursor (the listbox's active descendant). */
  async cursor(): Promise<string> {
    const id = await this.list.getAttribute("aria-activedescendant");
    if (id === null) return "";
    return (await this.#page.locator(`[id="${id}"]`).getAttribute("aria-label")) ?? "";
  }

  async expectCursor(name: string): Promise<void> {
    await expect.poll(() => this.cursor()).toBe(name);
  }

  /**
   * Moves the cursor to the row `name` with the keyboard only (Home, then Down until it is there),
   * in the list that has the focus; fails when the row is not in the list.
   */
  async cursorTo(name: string): Promise<void> {
    await expect(this.row(name)).toHaveCount(1);
    await this.#page.keyboard.press("Home");
    const count = await this.allRows.count();
    for (let step = 0; step <= count && (await this.cursor()) !== name; step += 1) {
      await this.#page.keyboard.press("ArrowDown");
    }
    await this.expectCursor(name);
  }

  /** Whether the list has keyboard focus now (no waiting). */
  async hasFocus(): Promise<boolean> {
    return this.list.evaluate(
      (list: unknown) =>
        (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === list,
    );
  }

  /** Whether the list has keyboard focus (the active panel). */
  async expectFocused(): Promise<void> {
    await expect(this.list).toBeFocused();
  }

  async click(name: string, modifiers: ("Control" | "Shift")[] = []): Promise<void> {
    await this.row(name).click({ modifiers });
  }

  async openWithDoubleClick(name: string): Promise<void> {
    await this.row(name).dblclick();
  }

  /** Shows `path` (text form, e.g. `/work/src`) by typing it into the path bar. */
  async goTo(path: string): Promise<void> {
    await this.region.getByRole("button", { name: "Edit path" }).click();
    await this.pathField.fill(path);
    await this.pathField.press("Enter");
  }

  async sortBy(column: "Name" | "Ext" | "Size" | "Modified"): Promise<void> {
    await this.region.getByRole("button", { name: new RegExp(`^${column}`) }).click();
  }
}

/** The page's `DataTransfer` and `File` (the e2e code is compiled without the DOM types). */
type FileWindow = {
  DataTransfer: new () => { items: { add(file: unknown): void } };
  File: new (parts: string[], name: string) => unknown;
};

/** Runs in the page: a `DataTransfer` holding the files, as a drag from the computer carries. */
function makeDataTransfer(files: readonly { name: string; content: string }[]): unknown {
  const page = globalThis as unknown as FileWindow;
  const transfer = new page.DataTransfer();
  for (const file of files) transfer.items.add(new page.File([file.content], file.name));
  return transfer;
}
