import { expect, type Locator, type Page } from "@playwright/test";

/** The personal settings dialog. */
export class SettingsDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Settings" });
  }

  async chooseTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await this.dialog.getByLabel("Theme").selectOption({ label: theme });
  }

  /** Where tabs opened by swiping past the last tab start (a setting of this device). */
  async chooseNewTabStart(start: "The current folder" | "The home folder"): Promise<void> {
    await this.dialog.getByLabel("Tabs opened by swiping start in").selectOption({ label: start });
  }

  /** How much room the touch UI takes on this device. */
  async chooseDensity(density: "Compact" | "Comfortable"): Promise<void> {
    await this.dialog.getByLabel("Touch sizes").selectOption({ label: density });
  }

  /** How the mouse selects in file lists on this device. */
  async chooseMouseSelection(mode: "Total Commander" | "Standard"): Promise<void> {
    const option =
      mode === "Total Commander"
        ? "Total Commander (right button marks, hold for the menu)"
        : "Standard (click selects, right button opens the menu)";
    await this.dialog.getByLabel("Mouse selection").selectOption({ label: option });
  }

  /** What a finger's drop of dragged items does on this device (owner decision 2026-12-21). */
  async chooseTouchDrop(
    choice: "Ask: Copy here or Move here" | "Always copy" | "Always move",
  ): Promise<void> {
    await this.dialog.getByLabel("Drop on touch").selectOption({ label: choice });
  }

  async setShowHidden(show: boolean): Promise<void> {
    await this.dialog.getByRole("checkbox", { name: "Show hidden files" }).setChecked(show);
  }

  /** Whether keyboard focus is inside the dialog. */
  async expectFocusInside(): Promise<void> {
    await expect
      .poll(() =>
        this.dialog.evaluate(
          (element: { contains(node: unknown): boolean; ownerDocument: { activeElement: unknown } }) =>
            element.contains(element.ownerDocument.activeElement),
        ),
      )
      .toBe(true);
  }

  /** Leaves the settings for the keyboard shortcuts page (`ShortcutsDialog`). */
  async openShortcuts(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Keyboard shortcuts…" }).click();
  }

  /** Leaves the settings for the action bar page (`ActionBarSettings`). */
  async openActionBar(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Action bar…" }).click();
  }

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save" }).click();
  }

  /** Closes the settings without saving. */
  async cancel(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(this.dialog).toBeHidden();
  }

  /** The theme the dialog shows (edited, not yet saved). */
  async expectTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await expect(this.dialog.getByLabel("Theme")).toHaveValue(theme.toLowerCase());
  }
}
