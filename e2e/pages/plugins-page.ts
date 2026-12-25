import { expect, type Locator, type Page } from "@playwright/test";
import { zipBytes } from "../fixtures/zip-file.ts";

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

/** The plugins page of the settings (brief 8.8, 11.11) and the restart it leads to. */
export class PluginsPage {
  readonly #page: Page;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.dialog = page.getByRole("dialog", { name: "Plugins" });
  }

  /** A listed plugin: a region named after it. */
  plugin(name: string): Locator {
    return this.dialog.getByRole("region", { name, exact: true });
  }

  async expectListed(name: string, texts: readonly string[]): Promise<void> {
    for (const text of texts) await expect(this.plugin(name)).toContainText(text);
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

  /** Disables or enables a listed plugin (no restart needed) and waits for its new status. */
  async setEnabled(name: string, enabled: boolean): Promise<void> {
    await this.plugin(name)
      .getByRole("button", { name: enabled ? "Enable" : "Disable", exact: true })
      .click();
    await expect(this.plugin(name)).toContainText(enabled ? "Enabled" : "Disabled");
  }

  /** Stages the plugin's removal, keeping or deleting its data. */
  async remove(name: string, deleteData: boolean): Promise<void> {
    await this.plugin(name).getByRole("button", { name: "Remove…" }).click();
    const ask = this.#page.getByRole("dialog", { name: `Remove ${name}?` });
    await ask
      .getByRole("checkbox", { name: "Also delete its settings and stored data" })
      .setChecked(deleteData);
    await ask.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(this.dialog).toBeVisible();
  }

  /** The settings page of a listed plugin. */
  settingsOf(name: string): Locator {
    return this.#page.getByRole("dialog", { name: `Settings: ${name}` });
  }

  /** Opens a plugin's settings page from its entry in the list. */
  async openSettings(name: string): Promise<void> {
    await this.plugin(name).getByRole("button", { name: "Settings…" }).click();
    await expect(this.settingsOf(name)).toBeVisible();
  }

  /** Types into a field of the open settings page (a secret field too). */
  async fillSetting(name: string, label: string, value: string): Promise<void> {
    await this.settingsOf(name).getByLabel(label, { exact: true }).fill(value);
  }

  /** Chooses the option shown as `option` in a choice field of the open settings page. */
  async chooseSetting(name: string, label: string, option: string): Promise<void> {
    await this.#choice(name, label).selectOption({ label: option });
  }

  /** A choice field of the open settings page has the option shown as `option` chosen. */
  async expectChoice(name: string, label: string, option: string): Promise<void> {
    await expect(
      this.#choice(name, label).getByRole("option", { name: option, exact: true }),
    ).toHaveJSProperty("selected", true);
  }

  #choice(name: string, label: string): Locator {
    return this.settingsOf(name).getByRole("combobox", { name: label, exact: true });
  }

  /** A field of the open settings page shows `value` and, under it, `note` (a secret: set or not). */
  async expectSetting(name: string, label: string, value: string, note?: string): Promise<void> {
    const field = this.settingsOf(name).getByLabel(label, { exact: true });
    await expect(field).toHaveValue(value);
    if (note !== undefined) await expect(field).toHaveAccessibleDescription(new RegExp(`^${note}`));
  }

  /** Saves the settings page; the plugins page comes back. */
  async saveSettings(name: string): Promise<void> {
    await this.settingsOf(name).getByRole("button", { name: "Save", exact: true }).click();
    await expect(this.settingsOf(name)).toHaveCount(0);
    await expect(this.dialog).toBeVisible();
  }

  /** Leaves the settings page unsaved. */
  async cancelSettings(name: string): Promise<void> {
    await this.settingsOf(name).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(this.dialog).toBeVisible();
  }

  /** "Restart now" from the notice above the list; the overlay shows, then the page reloads. */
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

  /** The buttons below the page are "Install from file…" and "Close", reached by Tab in this order. */
  async expectFooterOrder(): Promise<void> {
    const [install, close] = this.#footer();
    await install.focus();
    await this.#page.keyboard.press("Tab");
    await expect(close).toBeFocused();
  }

  /** Both buttons are inside the window and beside each other. */
  async expectFooterFits(): Promise<void> {
    const [install, close] = await Promise.all(this.#footer().map((button) => button.boundingBox()));
    if (!install || !close) throw new Error("The buttons below the plugins page are not shown");
    expect(install.x).toBeGreaterThanOrEqual(0);
    expect(install.x + install.width).toBeLessThanOrEqual(close.x);
    expect(close.x + close.width).toBeLessThanOrEqual(this.#page.viewportSize()?.width ?? 0);
    expect(Math.abs(install.y - close.y)).toBeLessThanOrEqual(1);
  }

  #footer(): readonly [Locator, Locator] {
    const button = (name: string) => this.dialog.getByRole("button", { name, exact: true });
    return [button("Install from file…"), button("Close")];
  }

  /** Closes the page; the settings dialog it was opened from comes back. */
  async close(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.dialog).toHaveCount(0);
  }
}
