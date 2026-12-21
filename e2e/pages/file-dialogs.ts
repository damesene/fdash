import { expect, type Locator, type Page } from "@playwright/test";

/** The dialogs of the file commands: copy, move, new folder, rename, delete. */
export class FileActionDialog {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** The open dialog with this title ("Copy", "Move", "New folder", "Rename", "Delete"). */
  named(title: string): Locator {
    return this.#page.getByRole(title === "Delete" ? "alertdialog" : "dialog", { name: title });
  }

  async expectOpen(title: string): Promise<void> {
    await expect(this.named(title)).toBeVisible();
  }

  /** The dialog's name field and its buttons lie inside the window (not under the keyboard). */
  async expectFieldAndButtonsInView(title: "New folder" | "Rename"): Promise<void> {
    const window = this.#page.viewportSize();
    if (window === null) throw new Error("The page has no viewport");
    const parts = [this.nameField(title), ...(await this.named(title).getByRole("button").all())];
    for (const part of parts) {
      await expect
        .poll(async () => {
          const box = await part.boundingBox();
          return box !== null && box.y >= 0 && box.y + box.height <= window.height + 0.5;
        }, `${title}: every part above the keyboard`)
        .toBe(true);
    }
  }

  async expectClosed(title: string): Promise<void> {
    await expect(this.named(title)).toBeHidden();
  }

  async chooseConflictPolicy(title: "Copy" | "Move", policy: string): Promise<void> {
    await this.named(title).getByLabel("If a name exists").selectOption({ label: policy });
  }

  async fillName(title: "New folder" | "Rename", name: string): Promise<void> {
    await this.nameField(title).fill(name);
  }

  nameField(title: "New folder" | "Rename"): Locator {
    return this.named(title).getByRole("textbox", { name: "Name" });
  }

  /** The editable target folder of a copy or move, in the path bar's text form. */
  targetField(title: "Copy" | "Move"): Locator {
    return this.named(title).getByRole("textbox", { name: "Target folder" });
  }

  async fillTarget(title: "Copy" | "Move", path: string): Promise<void> {
    await this.targetField(title).fill(path);
  }

  async expectConflictPolicy(title: "Copy" | "Move", policy: string): Promise<void> {
    await expect(
      this.named(title)
        .getByRole("combobox", { name: "If a name exists" })
        .getByRole("option", { name: policy, selected: true }),
    ).toHaveCount(1);
  }

  /** The error the dialog shows (its alert). */
  async expectError(title: string, text: string | RegExp): Promise<void> {
    await expect(this.named(title).getByRole("alert")).toHaveText(text);
  }

  async confirm(title: string, button = title === "New folder" ? "Create" : title): Promise<void> {
    await this.named(title).getByRole("button", { name: button, exact: true }).click();
  }

  /** Closes the dialog with its Cancel button. */
  async cancel(title: string): Promise<void> {
    await this.named(title).getByRole("button", { name: "Cancel", exact: true }).click();
  }

  /** The dialog waits for the core: its confirming button is off, Cancel still works. */
  async expectWaiting(title: string, button = title === "New folder" ? "Create" : title): Promise<void> {
    await expect(this.named(title).getByRole("button", { name: button, exact: true })).toBeDisabled();
    await expect(this.named(title).getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
  }

  /** The button that has keyboard focus in the dialog. */
  async expectFocusedButton(title: string, button: string): Promise<void> {
    await expect(this.named(title).getByRole("button", { name: button, exact: true })).toBeFocused();
  }
}

/** Uploaded files whose names exist: one choice for all of them. */
export class UploadConflictDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Files exist" });
  }

  async choose(choice: "Skip" | "Keep both" | "Overwrite"): Promise<void> {
    await this.dialog.getByRole("button", { name: choice, exact: true }).click();
  }
}

/** A running job asks what to do with an existing item. */
export class ConflictDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Item exists" });
  }

  /**
   * The dialog's title is in view and every value of its details (sizes, dates, the source's path)
   * gets at least half the dialog's width, so none is squeezed into a column one letter wide
   * (owner 2026-12-21).
   */
  async expectReadable(): Promise<void> {
    await expect(this.dialog.getByRole("heading", { name: "Item exists" })).toBeInViewport();
    const dialog = await this.dialog.boundingBox();
    if (dialog === null) throw new Error("The conflict dialog has no box");
    const values = this.dialog.getByRole("definition");
    await expect(values).toHaveCount(3);
    for (const value of await values.all()) {
      const box = await value.boundingBox();
      if (box === null) throw new Error("A conflict detail has no box");
      expect(box.width, `width of "${await value.textContent()}"`).toBeGreaterThanOrEqual(dialog.width / 2);
    }
  }

  async answer(choice: "Skip" | "Keep both" | "Overwrite", applyToAll = false): Promise<void> {
    if (applyToAll) await this.dialog.getByRole("checkbox", { name: /all conflicts/ }).check();
    await this.dialog.getByRole("button", { name: choice, exact: true }).click();
  }
}
