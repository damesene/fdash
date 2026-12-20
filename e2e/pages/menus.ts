import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Menus of commands (ui-kit `Menu`): a bottom sheet on a phone, a dropdown at the pressed button with
 * a mouse. Each holds a `menu` named by its title with `menuitem`s: the tab menu ("Tab <folder>"),
 * the path menu ("Path"), and the action bar's "More actions", "Sort" and "Selection".
 */
export class CommandMenus {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  named(title: string): Locator {
    return this.#page.getByRole("menu", { name: title, exact: true });
  }

  async expectOpen(title: string): Promise<void> {
    await expect(this.named(title)).toBeVisible();
  }

  async expectClosed(title: string): Promise<void> {
    await expect(this.named(title)).toBeHidden();
  }

  /** The menu's commands. */
  items(title: string): Locator {
    return this.named(title).getByRole("menuitem");
  }

  /** The labels of the menu's commands, in order. */
  async expectItems(title: string, items: readonly string[]): Promise<void> {
    await expect(this.items(title)).toHaveText([...items]);
  }

  /** A command the menu lists but that cannot run now. */
  async expectDisabled(title: string, item: string): Promise<void> {
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toBeDisabled();
  }

  async choose(title: string, item: string): Promise<void> {
    await this.named(title).getByRole("menuitem", { name: item, exact: true }).click();
  }

  /** Closes the menu without choosing (Escape). */
  async close(title: string): Promise<void> {
    await this.named(title).press("Escape");
    await this.expectClosed(title);
  }
}

/** Roots, bookmarks and saved tab sets: a dialog in the dual layout, a phantom page in the single one. */
export class BookmarksList {
  readonly #scope: Locator;

  constructor(scope: Locator) {
    this.#scope = scope;
  }

  get scope(): Locator {
    return this.#scope;
  }

  /** The entries of a group ("Roots", "Bookmarks", "Saved tab sets"), in order. */
  async expectGroup(group: string, names: readonly string[]): Promise<void> {
    await expect(this.#scope.getByRole("group", { name: group }).getByRole("button")).toHaveText([...names]);
  }

  async open(group: string, name: string): Promise<void> {
    await this.#scope.getByRole("group", { name: group }).getByRole("button", { name, exact: true }).click();
  }
}

/** The dialog asking for a tab set's name. */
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
