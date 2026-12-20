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

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save" }).click();
  }
}
