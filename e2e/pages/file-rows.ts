import { expect, type Locator } from "@playwright/test";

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

  /** Exactly these rows are selected. */
  async expectSelected(names: readonly string[]): Promise<void> {
    await expect(this.selectedRows).toHaveCount(names.length);
    for (const name of names) await expect(this.row(name)).toHaveAttribute("aria-selected", "true");
  }

  /** Waits until the list shows `folder` ("Roots" for the roots overview); it is named after it. */
  async expectFolder(folder: string): Promise<void> {
    await expect(this.list).toHaveAccessibleName(folder === "Roots" ? "Roots" : `Files in ${folder}`);
  }
}
