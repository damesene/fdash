import { expect, type Locator } from "@playwright/test";

/** The browser's `getComputedStyle` (the e2e code is compiled without the DOM types). */
type StyleWindow = { getComputedStyle(element: unknown): Readonly<Record<string, string>> };

/** Runs in the page: one computed style property of an element. */
function computed(element: unknown, property: string): string {
  return (globalThis as unknown as StyleWindow).getComputedStyle(element)[property] ?? "";
}

/** An element as `cursorName` reads it in the page (the e2e code is compiled without the DOM types). */
type NamedElement = {
  getAttribute(name: string): string | null;
  ownerDocument: { getElementById(id: string): NamedElement | null };
};

/**
 * Runs in the page: the name of a listbox's active descendant, `""` without one. One read of the
 * page, so a row that goes away meanwhile (a delete, a refresh) cannot leave a lookup of its id
 * waiting for an element that never comes back.
 */
function cursorName(list: unknown): string {
  const listbox = list as NamedElement;
  const id = listbox.getAttribute("aria-activedescendant");
  if (id === null) return "";
  return listbox.ownerDocument.getElementById(id)?.getAttribute("aria-label") ?? "";
}

/** The computed background of an element without a fill. */
const NO_FILL = "rgba(0, 0, 0, 0)";

/** The accessible name of a folder's parent row (shown as `..`, first in every folder). */
export const PARENT_ROW = "Parent folder";

/** Any accessible name but the parent row's. */
const NOT_PARENT = new RegExp(`^(?!${PARENT_ROW}$)`);

/**
 * The rows of a file list and its selection, read the same way wherever the list is shown: a
 * panel of the dual layout or the shown tab of the single layout.
 */
export abstract class FileRows {
  /** The file list (or the roots overview) the rows belong to. */
  abstract get list(): Locator;

  /**
   * The part of the page that holds the list and what is drawn over it: the rename field lies over
   * its row, outside the listbox (m6-accessibility item 12).
   */
  abstract get listArea(): Locator;

  /**
   * The entry rows of the list as rendered (large lists render only the visible part): every row
   * but the parent row, so counts and "the first row" mean the folder's items.
   */
  get rows(): Locator {
    return this.list.getByRole("option", { name: NOT_PARENT });
  }

  /** Every row as rendered, the parent row included. */
  get allRows(): Locator {
    return this.list.getByRole("option");
  }

  /** The row named `name` is where a drop would go (framed): it alone carries the marker. */
  async expectDropTargetRow(name: string): Promise<void> {
    await expect(this.list.getByTestId("drop-target-row")).toHaveCount(1);
    await expect(this.row(name).getByTestId("drop-target-row")).toHaveCount(1);
  }

  /** No row of the list is a drop target. */
  async expectNoDropTargetRow(): Promise<void> {
    await expect(this.list.getByTestId("drop-target-row")).toHaveCount(0);
  }

  /** The first row of the list is the parent row. */
  async expectParentRowFirst(): Promise<void> {
    // The folder's name can show before its rows: wait for the rows, then read the first one
    // (its locator retries the name, so a list still being replaced settles).
    await expect(this.allRows).not.toHaveCount(0);
    const [first] = await this.allRows.all();
    if (first === undefined) throw new Error("The list has no rows");
    await expect(first).toHaveAccessibleName(PARENT_ROW);
  }

  /** The parent row (`..`), first in every folder; the roots overview has none. */
  get parentRow(): Locator {
    return this.row(PARENT_ROW);
  }

  row(name: string): Locator {
    return this.list.getByRole("option", { name, exact: true });
  }

  /**
   * The named rows draw their file type's own icon from a plugin (`own`, a CSS mask; OQ-7) or the
   * core's generic icon (`generic`): no plugin names their type, or it is disabled.
   */
  async expectTypeIcons(own: readonly string[], generic: readonly string[]): Promise<void> {
    for (const name of [...own, ...generic]) {
      const icon = this.row(name).getByTestId("file-type-icon");
      await expect(icon).toBeVisible();
      await expect(icon.getByTestId("plugin-icon")).toHaveCount(own.includes(name) ? 1 : 0);
    }
  }

  get selectedRows(): Locator {
    return this.list.getByRole("option", { selected: true });
  }

  /** Where row `name` is on the page. */
  async rowBox(name: string): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await this.row(name).boundingBox();
    if (box === null) throw new Error(`Row ${name} is not on screen`);
    return box;
  }

  /** Exactly these rows are selected. */
  async expectSelected(names: readonly string[]): Promise<void> {
    await expect(this.selectedRows).toHaveCount(names.length);
    for (const name of names) await expect(this.row(name)).toHaveAttribute("aria-selected", "true");
  }

  /** Name of the row under the cursor (the listbox's active descendant), `""` without one. */
  async cursor(): Promise<string> {
    return this.list.evaluate(cursorName);
  }

  async expectCursor(name: string): Promise<void> {
    await expect.poll(() => this.cursor()).toBe(name);
  }

  /** The row under the cursor (the listbox's active descendant). */
  async cursorRow(): Promise<Locator> {
    const id = await this.list.getAttribute("aria-activedescendant");
    if (id === null) throw new Error("The list has no cursor row");
    return this.list.locator(`[id="${id}"]`);
  }

  /**
   * How the cursor is drawn on its row (docs/testing.md "Row states"), Total Commander style: in
   * the active panel a solid outline on a fill, in the other one a dashed outline and no fill,
   * on touch neither.
   */
  async expectCursorDrawn(state: "active" | "inactive" | "none"): Promise<void> {
    const style = { active: "solid", inactive: "dashed", none: "none" }[state];
    await expect.poll(async () => (await this.cursorRow()).evaluate(computed, "outlineStyle")).toBe(style);
    const fill = (await this.cursorRow()).evaluate(computed, "backgroundColor");
    if (state === "active") expect(await fill).not.toBe(NO_FILL);
    else expect(await fill).toBe(NO_FILL);
  }

  /** The list draws no frame or ring of its own (the active panel shows in its cursor only). */
  async expectNoListFrame(): Promise<void> {
    await expect(this.list).toHaveCSS("box-shadow", "none");
    await expect(this.list).toHaveCSS("outline-style", "none");
  }

  /**
   * Row `selected` is drawn as selected, Total Commander style: in the selection colour (another
   * text colour than row `unselected`), never bold and with no fill of its own (under the cursor
   * it has the cursor's fill, like any row).
   */
  async expectSelectionColour(selected: string, unselected: string): Promise<void> {
    const look = (name: string) => this.row(name).evaluate(computed, "color");
    expect(await look(selected)).not.toBe(await look(unselected));
    await expect(this.row(selected)).toHaveCSS("font-weight", "400");
    const cursorId = await this.list.getAttribute("aria-activedescendant");
    const fill = await this.row(selected).evaluate(computed, "backgroundColor");
    if ((await this.row(selected).getAttribute("id")) === cursorId) expect(fill).not.toBe(NO_FILL);
    else expect(fill).toBe(NO_FILL);
  }

  /** Row `name` shows `text` as what describes it, in another colour than its name. */
  async expectSecondaryText(name: string, text: string): Promise<void> {
    const secondary = this.row(name).getByTestId("secondary-text");
    await expect(secondary).toHaveText(text);
    const colour = await this.row(name).evaluate(computed, "color");
    expect(await secondary.evaluate(computed, "color")).not.toBe(colour);
  }

  /** Waits until the list shows `folder` ("Roots" for the roots overview); it is named after it. */
  async expectFolder(folder: string): Promise<void> {
    await expect(this.list).toHaveAccessibleName(folder === "Roots" ? "Roots" : `Files in ${folder}`);
  }
}
