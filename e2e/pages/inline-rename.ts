import { expect, type Locator } from "@playwright/test";
import type { FileRows } from "./file-rows.ts";

/** The part of a text field's value that is selected (runs in the page). */
function selectedText(element: unknown): string {
  const field = element as { value: string; selectionStart: number | null; selectionEnd: number | null };
  return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
}

/**
 * The rename edited in its row on a desktop (owner decision 2026-12-22, Total Commander style):
 * the name field in the row of the renamed entry, named "New name of <name>", its selection and
 * its error (the field's accessible description).
 */
export class InlineRenameEditor {
  readonly #rows: FileRows;

  constructor(rows: FileRows) {
    this.#rows = rows;
  }

  /** The field editing the entry named `name`. */
  field(name: string): Locator {
    return this.#rows.list.getByRole("textbox", { name: `New name of ${name}`, exact: true });
  }

  /** The field is open in the row of `name` and has the focus. */
  async expectOpen(name: string): Promise<void> {
    await expect(this.field(name)).toBeFocused();
    await expect(this.#rows.row(name).getByRole("textbox")).toHaveCount(1);
  }

  async expectClosed(name: string): Promise<void> {
    await expect(this.field(name)).toHaveCount(0);
  }

  /** The field holds `value` and selects exactly `selected`. */
  async expectSelection(name: string, value: string, selected: string): Promise<void> {
    await expect(this.field(name)).toHaveValue(value);
    await expect.poll(() => this.field(name).evaluate(selectedText)).toBe(selected);
  }

  /** Replaces the field's text. */
  async fill(name: string, text: string): Promise<void> {
    await this.field(name).fill(text);
  }

  /** The field says why the name cannot be used (an alert that describes it). */
  async expectError(name: string, text: string | RegExp): Promise<void> {
    await expect(this.field(name)).toHaveAttribute("aria-invalid", "true");
    await expect(this.field(name)).toHaveAccessibleDescription(text);
    await expect(this.#rows.list.getByRole("alert")).toHaveText(text);
  }

  /** The cursor row of the list is `name`. */
  async expectCursorOn(name: string): Promise<void> {
    await expect(async () => {
      await expect(await this.#rows.cursorRow()).toHaveAccessibleName(name, { timeout: 500 });
    }).toPass();
  }
}
