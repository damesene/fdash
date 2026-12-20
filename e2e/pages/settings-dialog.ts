import type { Locator, Page } from "@playwright/test";

/** The personal settings dialog. */
export class SettingsDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Settings" });
  }

  async chooseTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await this.dialog.getByLabel("Theme").selectOption({ label: theme });
  }

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save" }).click();
  }
}
