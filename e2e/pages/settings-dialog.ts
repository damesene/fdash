import { expect, type Locator, type Page } from "@playwright/test";

/** The personal settings dialog. */
export class SettingsDialog {
  readonly #page: Page;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.dialog = page.getByRole("dialog", { name: "Settings" });
  }

  async chooseTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await this.dialog.getByLabel("Theme").selectOption({ label: theme });
  }

  /** Where tabs opened by swiping past the last tab start (a setting of this device). */
  async chooseNewTabStart(start: "The current folder" | "The home folder"): Promise<void> {
    await this.dialog.getByLabel("Tabs opened by swiping start in").selectOption({ label: start });
  }

  async setShowHidden(show: boolean): Promise<void> {
    await this.dialog.getByRole("checkbox", { name: "Show hidden files" }).setChecked(show);
  }

  /** Whether keyboard focus is inside the dialog. */
  async expectFocusInside(): Promise<void> {
    await expect
      .poll(() => this.#page.evaluate('document.activeElement?.closest("dialog")?.open === true'))
      .toBe(true);
  }

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save" }).click();
  }
}
