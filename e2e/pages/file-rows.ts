import { expect, type Locator } from "@playwright/test";

/** The browser's `getComputedStyle` (the e2e code is compiled without the DOM types). */
type StyleWindow = { getComputedStyle(element: unknown): Readonly<Record<string, string>> };

/** Runs in the page: one computed style property of an element. */
function computed(element: unknown, property: string): string {
  return (globalThis as unknown as StyleWindow).getComputedStyle(element)[property] ?? "";
}

/** The computed background of an element without a fill. */
const NO_FILL = "rgba(0, 0, 0, 0)";

/**
 * The rows of a file list and its selection, read the same way wherever the list is shown: a
 * panel of the dual layout or the shown tab of the single layout.
 */
export abstract class FileRows {
  /** The file list (or the roots overview) the rows belong to. */
  abstract get list(): Locator;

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

  /** Waits until the list shows `folder` ("Roots" for the roots overview); it is named after it. */
  async expectFolder(folder: string): Promise<void> {
    await expect(this.list).toHaveAccessibleName(folder === "Roots" ? "Roots" : `Files in ${folder}`);
  }
}
