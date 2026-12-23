import { expect, type Locator, type Page } from "@playwright/test";

/** About fdash, opened from the end of the app menu (owner decision 2026-12-21). */
export class AboutDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "About fdash" });
  }

  /** It names the author, links the source code and shows the core's version and the API's. */
  async expectContents(): Promise<void> {
    await expect(this.dialog).toBeVisible();
    const source = this.dialog.getByRole("link", { name: "github.com/fdash-app/fdash" });
    await expect(source).toHaveAttribute("href", "https://github.com/fdash-app/fdash");
    await expect(source).toHaveAttribute("target", "_blank");
    await expect(this.dialog.getByRole("term")).toHaveText(["Author", "Version", "API", "Licence"]);
    // The core answered: its version is shown, never "unknown".
    await expect(this.dialog.getByRole("definition")).toHaveText([
      "Ondřej Slíva",
      /^(?!unknown).+/,
      /^\d+\.\d+\.\d+$/,
      "AGPL-3.0-or-later",
    ]);
  }

  async close(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.dialog).toHaveCount(0);
  }
}
