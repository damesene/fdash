import { expect, type Locator, type Page } from "@playwright/test";

/** One file panel ("Left panel" or "Right panel"): tabs, path, file list and status line. */
export class FilePanel {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page, side: "Left" | "Right") {
    this.#page = page;
    this.region = page.getByRole("region", { name: `${side} panel` });
  }

  /** The file list (or the roots overview) of the active tab. */
  get list(): Locator {
    return this.region.getByRole("listbox");
  }

  /** Whether the list draws the active-panel frame (it does while it is active and focused). */
  async expectFramed(framed: boolean): Promise<void> {
    if (framed) await expect(this.list).not.toHaveCSS("box-shadow", "none");
    else await expect(this.list).toHaveCSS("box-shadow", "none");
  }

  /** Every row of the list as rendered (large lists render only the visible part). */
  get rows(): Locator {
    return this.list.getByRole("option");
  }

  row(name: string): Locator {
    return this.list.getByRole("option", { name, exact: true });
  }

  get selectedRows(): Locator {
    return this.list.getByRole("option", { selected: true });
  }

  /** Exactly these rows are selected. */
  async expectSelected(names: readonly string[]): Promise<void> {
    await expect(this.selectedRows).toHaveCount(names.length);
    for (const name of names) await expect(this.row(name)).toHaveAttribute("aria-selected", "true");
  }

  get tabs(): Locator {
    return this.region.getByRole("tablist").getByRole("tab");
  }

  tab(name: string): Locator {
    return this.region.getByRole("tablist").getByRole("tab", { name, exact: true });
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
    return this.region.getByRole("tablist").getByRole("tab", { selected: true });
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

  /** The text field of the path bar (shown after Alt+L or the edit button). */
  get pathField(): Locator {
    return this.region.getByRole("textbox", { name: "Path" });
  }

  get status(): Locator {
    return this.region.getByRole("status");
  }

  /** The error shown instead of the file list when the folder cannot be listed (its alert). */
  get listError(): Locator {
    return this.region.getByRole("alert");
  }

  /** Waits until the panel shows `folder` ("Roots" for the roots overview); the list is named after it. */
  async expectFolder(folder: string): Promise<void> {
    await expect(this.list).toHaveAccessibleName(folder === "Roots" ? "Roots" : `Files in ${folder}`);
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
