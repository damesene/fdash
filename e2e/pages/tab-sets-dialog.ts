import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";

/** The tab sets module's dialog asking for a new tab set's name. */
export class TabSetDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Save tab set" });
  }

  async save(name: string): Promise<void> {
    await this.dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await this.dialog.getByRole("button", { name: "Save" }).click();
    await expect(this.dialog).toBeHidden();
  }
}

/** Removes the tab sets of earlier tests through the API (the store's `tab-sets` collection). */
export async function clearTabSets(request: APIRequestContext): Promise<void> {
  const listed = (await (await request.get("/api/v1/me/data/tab-sets")).json()) as {
    items: { id: string; revision: number }[];
  };
  for (const item of listed.items) {
    const response = await request.delete(`/api/v1/me/data/tab-sets/${item.id}`, {
      headers: { "x-fdash": "1", "if-match": `"${item.revision}"` },
    });
    if (response.status() !== 204) throw new Error(`Tab set not removed: ${response.status()}`);
  }
}
