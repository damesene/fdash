import { expect, type Locator, type Page } from "@playwright/test";

/** A running job found a name the target cannot store (G45) and asks before writing anything. */
export class InvalidNameDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Name not allowed" });
  }

  /** The dialog offers `name` as the name the target can store (its first detail, then the source). */
  async expectSuggestion(name: string): Promise<void> {
    await expect(this.dialog.getByRole("definition")).toHaveText([name, /./]);
  }

  async answer(choice: "Skip" | "Use suggested name" | "Cancel job", applyToAll = false): Promise<void> {
    if (applyToAll) await this.dialog.getByRole("checkbox", { name: /all such names/ }).check();
    await this.dialog.getByRole("button", { name: choice, exact: true }).click();
  }
}
