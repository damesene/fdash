import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The read-only "File types" page of the settings (OQ-11): each file type a region named after
 * it, the facts as terms and values; modules add regions of their own after them.
 */
export class FileTypesPage {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "File types" });
  }

  /** A file type, or a module's section: a region named by its heading. */
  section(name: string): Locator {
    return this.dialog.getByRole("region", { name, exact: true });
  }

  /** The section shows each term with exactly its value. */
  async expectFacts(section: string, facts: Readonly<Record<string, string>>): Promise<void> {
    const region = this.section(section);
    await expect(region).toBeVisible();
    await expect(async () => {
      const terms = await region.getByRole("term").allTextContents();
      const values = await region.getByRole("definition").allTextContents();
      const shown = Object.fromEntries(terms.map((term, index) => [term, values[index]]));
      for (const [term, value] of Object.entries(facts)) expect(shown[term], term).toBe(value);
    }).toPass();
  }

  async expectAbsent(section: string): Promise<void> {
    await expect(this.dialog).toBeVisible();
    await expect(this.section(section)).toHaveCount(0);
  }

  async close(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.dialog).toHaveCount(0);
  }
}
