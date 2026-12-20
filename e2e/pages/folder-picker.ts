import { expect, type Locator, type Page } from "@playwright/test";

/** The folder picker of Copy to, Move to and F5/F6 without a visible target (brief 11.5). */
export class FolderPicker {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** The picker with this title ("Copy to folder", "Move to folder"). */
  named(title: string): Locator {
    return this.#page.getByRole("dialog", { name: title });
  }

  async expectOpen(title: string): Promise<void> {
    await expect(this.named(title)).toBeVisible();
  }

  async expectClosed(title: string): Promise<void> {
    await expect(this.named(title)).toBeHidden();
  }

  /** Opens a starting point: a folder of a group ("Open tabs", "Roots", "Bookmarks", "Tab set Work"). */
  async open(title: string, group: string, name: string): Promise<void> {
    await this.named(title)
      .getByRole("group", { name: group })
      .getByRole("button", { name, exact: true })
      .click();
  }

  /** Names of the starting points listed in a group, in order. */
  async expectGroup(title: string, group: string, names: readonly string[]): Promise<void> {
    await expect(this.named(title).getByRole("group", { name: group }).getByRole("button")).toHaveText([
      ...names,
    ]);
  }

  /** Goes into a subfolder of the folder shown. */
  async openFolder(title: string, name: string): Promise<void> {
    await this.named(title)
      .getByRole("group", { name: "Folders" })
      .getByRole("button", { name, exact: true })
      .click();
  }

  async up(title: string): Promise<void> {
    await this.named(title).getByRole("button", { name: "Up one folder" }).click();
  }

  /** Waits until the picker shows `path` (text form, e.g. `/work/dst`). */
  async expectFolder(title: string, path: string): Promise<void> {
    await expect(this.named(title).getByRole("status", { name: "Folder" })).toHaveText(path);
  }

  /** The folder shown cannot be chosen (for example a read-only root as a copy target). */
  async expectChooseDisabled(title: string): Promise<void> {
    await expect(this.named(title).getByRole("button", { name: "Choose this folder" })).toBeDisabled();
  }

  async choose(title: string): Promise<void> {
    await this.named(title).getByRole("button", { name: "Choose this folder" }).click();
  }

  async cancel(title: string): Promise<void> {
    await this.named(title).getByRole("button", { name: "Cancel" }).click();
  }
}
