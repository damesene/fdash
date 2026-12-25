import { expect, type Locator, type Page } from "@playwright/test";
import { zipBytes } from "../fixtures/zip-file.ts";
import { SettingsDialog } from "./settings-dialog.ts";

/** A plugin package for the install flow: a manifest only, asking to read files and one host. */
export const POSTERS_PACKAGE = {
  fileName: "posters-1.0.0.fdplug",
  name: "E2E posters",
  version: "1.0.0",
  manifest: {
    id: "e2e-posters",
    name: "E2E posters",
    version: "1.0.0",
    api: "^0.6.0",
    description: "Installed and removed by the plugin administration spec.",
    permissions: { fs: "read", network: ["posters.example.org"] },
  },
} as const;

const RESTART_NOTICE = "Changes take effect after a restart";

/** The plugins page of the settings, the page of one plugin (brief 8.8, 11.11), and the restart they lead to. */
export class PluginsPage {
  readonly #page: Page;
  readonly #settings: SettingsDialog;
  /** The settings while they show the list of plugins. */
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#settings = new SettingsDialog(page);
    this.dialog = this.#settings.page("Plugins");
  }

  /** A listed plugin: a region named after it. */
  plugin(name: string): Locator {
    return this.dialog.getByRole("region", { name, exact: true });
  }

  async expectListed(name: string, texts: readonly string[]): Promise<void> {
    for (const text of texts) await expect(this.plugin(name)).toContainText(text);
  }

  /** Whether the list says "Built in" at the plugin, which its row's description tells a screen reader too. */
  async expectBuiltIn(name: string, builtIn: boolean): Promise<void> {
    const row = this.plugin(name);
    await expect(row).toBeVisible();
    if (!builtIn) return expect(row).not.toContainText("Built in");
    await expect(row).toContainText("Built in");
    await expect(row).toHaveAccessibleDescription(/Built in/);
  }

  /** The plugin is listed and its switch is on or off. */
  async expectEnabled(name: string, enabled: boolean): Promise<void> {
    await expect(this.#switch(name)).toBeChecked({ checked: enabled });
  }

  #switch(name: string): Locator {
    return this.plugin(name).getByRole("switch", { name, exact: true });
  }

  /** The plugin's page shows each term with exactly its value ("Version": "1.0.0"); then the list comes back. */
  async expectFacts(name: string, facts: Readonly<Record<string, string>>): Promise<void> {
    await this.openSettings(name);
    const page = this.settingsOf(name);
    await expect(async () => {
      const terms = await page.getByRole("term").allTextContents();
      const values = await page.getByRole("definition").allTextContents();
      const shown = Object.fromEntries(terms.map((term, index) => [term, values[index]]));
      for (const [term, value] of Object.entries(facts)) expect(shown[term], term).toBe(value);
    }).toPass();
    await this.leaveSettings(name);
  }

  async expectAbsent(name: string): Promise<void> {
    await expect(this.dialog).toBeVisible();
    await expect(this.plugin(name)).toHaveCount(0);
  }

  /** Chooses the package in the file chooser and checks the confirmation before installing it. */
  async install(pkg: typeof POSTERS_PACKAGE): Promise<void> {
    const chooser = this.#page.waitForEvent("filechooser");
    await this.dialog.getByRole("button", { name: "Install from file…" }).click();
    await (await chooser).setFiles({
      name: pkg.fileName,
      mimeType: "application/zip",
      buffer: zipBytes({ "manifest.json": JSON.stringify(pkg.manifest) }),
    });
    const confirm = this.#page.getByRole("dialog", { name: `Install ${pkg.name} ${pkg.version}?` });
    await expect(confirm).toContainText("Read your files");
    await expect(confirm).toContainText(`Connect to ${pkg.manifest.permissions.network[0]} from the server`);
    await expect(confirm).toContainText("Install only plugins you trust");
    await confirm.getByRole("button", { name: "Install", exact: true }).click();
    await expect(this.dialog).toBeVisible();
  }

  /** Switches a listed plugin off or on (no restart needed) and waits until it is. */
  async setEnabled(name: string, enabled: boolean): Promise<void> {
    // It follows the core's answer, which `setChecked` does not wait for.
    const button = this.#switch(name);
    if ((await button.isChecked()) !== enabled) await button.click();
    await this.expectEnabled(name, enabled);
  }

  /** Stages the plugin's removal on its page, keeping or deleting its data, and goes back to the list. */
  async remove(name: string, deleteData: boolean): Promise<void> {
    await this.openSettings(name);
    await this.settingsOf(name).getByRole("button", { name: "Remove…" }).click();
    const ask = this.#page.getByRole("dialog", { name: `Remove ${name}?` });
    await ask
      .getByRole("checkbox", { name: "Also delete its settings and stored data" })
      .setChecked(deleteData);
    await ask.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(this.settingsOf(name)).toContainText("Removed after restart");
    await this.leaveSettings(name);
  }

  /** The page of a listed plugin, with its settings. */
  settingsOf(name: string): Locator {
    return this.#settings.page(name);
  }

  /** Opens a plugin's page from its entry in the list. */
  async openSettings(name: string): Promise<void> {
    await this.plugin(name).getByRole("button", { name, exact: true }).click();
    await expect(this.settingsOf(name)).toBeVisible();
  }

  /** Types into a field of the open plugin's page; Enter saves it. */
  async fillSetting(name: string, label: string, value: string): Promise<void> {
    const field = this.settingsOf(name).getByLabel(label, { exact: true });
    await field.fill(value);
    await field.press("Enter");
  }

  /** Stores a key (a secret setting) with its own Save. */
  async storeKey(name: string, label: string, value: string): Promise<void> {
    const key = this.#key(name, label);
    await key.getByRole("button", { name: /^(Set|Replace)…$/ }).click();
    await key.getByLabel(`New value of ${label}`, { exact: true }).fill(value);
    await key.getByRole("button", { name: "Save", exact: true }).click();
    await this.expectKey(name, label, true);
  }

  /** Whether a key is stored. The page never has the key itself: there is no field while it is not being replaced. */
  async expectKey(name: string, label: string, stored: boolean): Promise<void> {
    const key = this.#key(name, label);
    await expect(key).toContainText(stored ? "Stored" : "Not set");
    await expect(key.getByLabel(`New value of ${label}`, { exact: true })).toHaveCount(0);
  }

  #key(name: string, label: string): Locator {
    return this.settingsOf(name).getByRole("group", { name: label, exact: true });
  }

  /** Chooses the option shown as `option` in a choice field of the open plugin's page. */
  async chooseSetting(name: string, label: string, option: string): Promise<void> {
    await this.#choice(name, label).selectOption({ label: option });
  }

  /** A choice field of the open plugin's page has the option shown as `option` chosen. */
  async expectChoice(name: string, label: string, option: string): Promise<void> {
    await expect(
      this.#choice(name, label).getByRole("option", { name: option, exact: true }),
    ).toHaveJSProperty("selected", true);
  }

  #choice(name: string, label: string): Locator {
    return this.settingsOf(name).getByRole("combobox", { name: label, exact: true });
  }

  /** A field of the open plugin's page shows `value`. */
  async expectSetting(name: string, label: string, value: string): Promise<void> {
    await expect(this.settingsOf(name).getByLabel(label, { exact: true })).toHaveValue(value);
  }

  /** The changes are stored; goes back to the list of plugins. */
  async saveSettings(name: string): Promise<void> {
    await this.#settings.expectSaved();
    await this.leaveSettings(name);
  }

  /** From the plugin's page back to the list of plugins. */
  async leaveSettings(name: string): Promise<void> {
    await this.settingsOf(name).getByRole("button", { name: "Back to the plugins" }).click();
    await expect(this.dialog).toBeVisible();
  }

  /** "Restart now" from the strip below the list; the overlay shows, then the page reloads. */
  async restartNow(): Promise<void> {
    const notice = this.dialog.getByRole("region", { name: RESTART_NOTICE });
    await notice.getByRole("button", { name: "Restart now" }).click();
    const overlay = this.#page.getByRole("alertdialog", { name: "Restarting…" });
    await expect(overlay).toBeVisible();
    // The page reloads by itself once the new start answers: the overlay goes with the old page.
    await expect(overlay).toBeHidden({ timeout: 60_000 });
  }

  async expectRestartNotice(shown: boolean): Promise<void> {
    await expect(this.dialog.getByRole("region", { name: RESTART_NOTICE })).toHaveCount(shown ? 1 : 0);
  }

  /** The buttons in the header are "Install from file…" and "Close", reached by Tab in this order. */
  async expectHeaderOrder(): Promise<void> {
    const [install, close] = this.#header();
    await install.focus();
    await this.#page.keyboard.press("Tab");
    await expect(close).toBeFocused();
  }

  /** Both buttons are inside the window and beside each other. */
  async expectHeaderFits(): Promise<void> {
    const [install, close] = await Promise.all(this.#header().map((button) => button.boundingBox()));
    if (!install || !close) throw new Error("The buttons of the plugins page are not shown");
    expect(install.x).toBeGreaterThanOrEqual(0);
    expect(install.x + install.width).toBeLessThanOrEqual(close.x);
    expect(close.x + close.width).toBeLessThanOrEqual(this.#page.viewportSize()?.width ?? 0);
    // Their middles are on one line: the buttons have different heights.
    expect(Math.abs(install.y + install.height / 2 - close.y - close.height / 2)).toBeLessThanOrEqual(1);
  }

  #header(): readonly [Locator, Locator] {
    const button = (name: string) => this.dialog.getByRole("button", { name, exact: true });
    return [button("Install from file…"), button("Close")];
  }
}
