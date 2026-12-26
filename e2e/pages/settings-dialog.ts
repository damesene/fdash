import { expect, type Locator, type Page } from "@playwright/test";

/** The categories of the settings. */
export type SettingsCategory =
  | "Appearance"
  | "Files and tabs"
  | "Layout and input"
  | "Keyboard shortcuts"
  | "Action bar"
  | "File types"
  | "Plugins"
  | "About fdash";

/**
 * The settings (docs/progress/settings-plan.md): a window with a list of categories and one page; where it is one
 * column wide the page takes the place of the list. Every change is saved at once.
 */
export class SettingsDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  }

  /** The window while it shows the page of this title. */
  page(title: string): Locator {
    return this.dialog.filter({
      has: this.dialog.page().getByRole("heading", { level: 2, name: title, exact: true }),
    });
  }

  /** Shows the page of a category, in one column by way of the list. */
  async show(category: SettingsCategory): Promise<void> {
    await expect(this.dialog).toBeVisible();
    const back = this.dialog.getByRole("button", { name: "Back to the list" });
    const beside = this.#category(category);
    await expect(back.or(beside)).toBeVisible();
    if (await back.isVisible()) await back.click();
    await beside.click();
    await expect(this.page(category)).toBeVisible();
  }

  /** A category in the list; in one column its name goes on with what it holds. */
  #category(name: SettingsCategory): Locator {
    return this.#categories.getByRole("button", { name: new RegExp(`^${name}`) });
  }

  get #categories(): Locator {
    return this.dialog.getByRole("navigation", { name: "Categories" });
  }

  /** The search over all settings. */
  get search(): Locator {
    return this.dialog.getByRole("searchbox", { name: "Search settings" });
  }

  /** Text found in the search field; the results follow. */
  async find(text: string): Promise<void> {
    await this.search.fill(text);
    await expect(this.dialog.getByRole("heading", { name: `Results for “${text}”` })).toBeAttached();
  }

  /** A setting with a list of choices, on the page shown or among the results. */
  choice(name: string): Locator {
    return this.dialog.getByRole("combobox", { name, exact: true });
  }

  /** How many results the search has in a category. */
  async expectFound(category: SettingsCategory, count: number): Promise<void> {
    await expect(this.#category(category)).toHaveAccessibleDescription(new RegExp(`^${count} results?$`));
  }

  /** The window has this size and place whatever it shows. */
  async box(): Promise<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }> {
    const box = await this.dialog.boundingBox();
    if (box === null) throw new Error("The settings are not shown");
    return box;
  }

  async chooseTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await this.show("Appearance");
    await this.choice("Theme").selectOption({ label: theme });
  }

  /** Where tabs opened by swiping past the last tab start (a setting of this device). */
  async chooseNewTabStart(start: "Current folder" | "Home folder"): Promise<void> {
    await this.show("Files and tabs");
    await this.choice("Tabs opened by swiping").selectOption({ label: start });
  }

  /** How much room the touch UI takes on this device. */
  async chooseDensity(density: "Compact" | "Comfortable"): Promise<void> {
    await this.show("Layout and input");
    await this.choice("Touch sizes").selectOption({ label: density });
  }

  /** How the mouse selects in file lists on this device. */
  async chooseMouseSelection(mode: "Total Commander" | "Standard"): Promise<void> {
    await this.show("Layout and input");
    await this.choice("A click").selectOption({ label: mode });
  }

  /** What the right button does in the Total Commander mouse mode (owner decision 2026-12-21). */
  async chooseRightButton(choice: "Marks files" | "Opens the menu"): Promise<void> {
    await this.show("Layout and input");
    await this.choice("Right button").selectOption({ label: choice });
  }

  /** The Right button setting applies to the Total Commander mode only: disabled in Standard. */
  async expectRightButtonEnabled(enabled: boolean): Promise<void> {
    await this.show("Layout and input");
    const button = this.choice("Right button");
    await (enabled ? expect(button).toBeEnabled() : expect(button).toBeDisabled());
  }

  /** What a finger's drop of dragged items does on this device (owner decision 2026-12-21). */
  async chooseTouchDrop(choice: "Ask" | "Always copy" | "Always move"): Promise<void> {
    await this.show("Files and tabs");
    await this.choice("Dropping with a finger").selectOption({ label: choice });
  }

  /** Shows the plugins page (brief 11.11, `PluginsPage`). */
  async openPlugins(): Promise<void> {
    await this.show("Plugins");
  }

  /** Shows the read-only file types page (OQ-11, `FileTypesPage`). */
  async openFileTypes(): Promise<void> {
    await this.show("File types");
  }

  /** Shows the keyboard shortcuts page (`ShortcutsDialog`). */
  async openShortcuts(): Promise<void> {
    await this.show("Keyboard shortcuts");
  }

  /** Shows the action bar page (`ActionBarSettings`). */
  async openActionBar(): Promise<void> {
    await this.show("Action bar");
  }

  /** Turns a switch of a category on or off. */
  async setSwitch(category: SettingsCategory, name: string, on: boolean): Promise<void> {
    await this.show(category);
    const button = this.dialog.getByRole("switch", { name, exact: true });
    if ((await button.isChecked()) !== on) await button.click();
    await expect(button).toBeChecked({ checked: on });
  }

  async setShowHidden(show: boolean): Promise<void> {
    await this.setSwitch("Files and tabs", "Show hidden files", show);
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

  /** The strip under the page says that the last change is stored. */
  async expectSaved(): Promise<void> {
    await expect(this.dialog.getByTestId("settings-status")).toHaveText("Saved");
  }

  /** The strip under the page is in the window and says `text`. */
  async expectStatusOnScreen(text: string): Promise<void> {
    const status = this.dialog.getByTestId("settings-status");
    await expect(status).toHaveText(text);
    await expect(status).toBeInViewport({ ratio: 1 });
  }

  /** The changes are stored; closes the settings. */
  async save(): Promise<void> {
    await this.expectSaved();
    await this.close();
  }

  /** Closes the settings, whichever page they show. */
  async close(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.dialog).toBeHidden();
  }

  /** The theme the settings show. */
  async expectTheme(theme: "System" | "Light" | "Dark"): Promise<void> {
    await this.show("Appearance");
    await expect(this.choice("Theme")).toHaveValue(theme.toLowerCase());
  }
}
