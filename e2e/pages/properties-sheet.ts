import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The "Properties" sheet of the selection (the Info action): a dialog with a mouse, a bottom sheet
 * on touch, the facts as terms and values.
 */
export class PropertiesSheet {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Properties" });
  }

  /** The sheet shows each term with exactly its value (it may change while the type is detected). */
  async expectFacts(facts: Readonly<Record<string, string>>): Promise<void> {
    await expect(this.dialog).toBeVisible();
    await expect(async () => {
      const terms = await this.dialog.getByRole("term").allTextContents();
      const values = await this.dialog.getByRole("definition").allTextContents();
      const shown = Object.fromEntries(terms.map((term, index) => [term, values[index]]));
      for (const [term, value] of Object.entries(facts)) expect(shown[term], term).toBe(value);
    }).toPass();
  }

  async close(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.dialog).toHaveCount(0);
  }
}
