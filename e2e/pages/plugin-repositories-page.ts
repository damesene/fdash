import { expect, type Locator, type Page } from "@playwright/test";
import type { FdashApp } from "./fdash-app.ts";
import { PluginsPage } from "./plugins-page.ts";

/**
 * What plugin repositories add to the plugins page (ADR-0047): the tabs "Installed" and "Available", the check for
 * updates, and the confirmation of a downloaded package.
 */
export class PluginRepositoriesPage {
  readonly #page: Page;
  readonly #app: FdashApp;
  readonly plugins: PluginsPage;

  constructor(page: Page, app: FdashApp) {
    this.#page = page;
    this.#app = app;
    this.plugins = new PluginsPage(page);
  }

  /** Opens the plugins page from the settings; "Installed" is shown first. */
  async open(): Promise<void> {
    await this.#app.openSettings();
    await this.#app.settings.openPlugins();
    await expect(this.plugins.dialog).toBeVisible();
  }

  async showTab(name: "Installed" | "Available"): Promise<void> {
    const tab = this.plugins.dialog.getByRole("tab", { name: new RegExp(`^${name}\\b`) });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }

  /** "Look now", or "Try again" after a failed look, until the repositories answered. */
  async check(): Promise<void> {
    const answered = this.#page.waitForResponse((response) => response.url().endsWith("/refresh"));
    await this.plugins.dialog.getByRole("button", { name: /^(Look now|Try again)$/ }).click();
    await answered;
  }

  async search(text: string): Promise<void> {
    await this.plugins.dialog.getByRole("searchbox", { name: "Search plugins" }).fill(text);
  }

  async expectText(text: string): Promise<void> {
    await expect(this.plugins.dialog).toContainText(text);
  }

  /** The category "Plugins" says how many updates there are, beside its name and to a screen reader. */
  async expectUpdates(count: number): Promise<void> {
    await expect(
      this.plugins.dialog.getByRole("navigation").getByRole("button", { name: /^Plugins/ }),
    ).toHaveAccessibleDescription(new RegExp(`${count} updates?$`));
  }

  /** The plugin is the first in the list. */
  async expectFirst(plugin: string): Promise<void> {
    const entries = this.plugins.dialog.getByRole("tabpanel").getByRole("listitem");
    await expect.poll(async () => (await entries.allTextContents())[0]).toContain(plugin);
  }

  /** Presses a button of a plugin's entry that leads to the confirmation of a downloaded package. */
  async download(plugin: string, button: string): Promise<void> {
    await this.plugins.plugin(plugin).getByRole("button", { name: button, exact: true }).click();
  }

  /** The confirmation says all of `texts`; Install stages the change and the plugins page comes back. */
  async confirm(title: string, texts: readonly string[]): Promise<void> {
    const dialog = this.#page.getByRole("dialog", { name: title, exact: true });
    for (const text of texts) await expect(dialog).toContainText(text);
    await dialog.getByRole("button", { name: "Install", exact: true }).click();
    await expect(this.plugins.dialog).toBeVisible();
  }

  async openVersions(plugin: string): Promise<void> {
    await this.plugins
      .plugin(plugin)
      .getByRole("button", { name: `${plugin}, versions`, exact: true })
      .click();
    await expect(this.#versions(plugin)).toBeVisible();
  }

  async showPrereleases(plugin: string): Promise<void> {
    await this.plugins.plugin(plugin).getByRole("checkbox", { name: "Show pre-releases" }).check();
  }

  /** The version list has one entry for each of `versions`, with its text. */
  async expectVersions(plugin: string, versions: readonly RegExp[]): Promise<void> {
    await expect(this.#versions(plugin).getByRole("listitem")).toHaveText([...versions]);
  }

  /** Installs a version from the version list. */
  async chooseVersion(plugin: string, version: string): Promise<void> {
    const name = `Install ${version}…`;
    await this.#versions(plugin).getByRole("button", { name, exact: true }).click();
  }

  /** The entry has no button that removes the plugin. */
  async expectNoRemoval(plugin: string): Promise<void> {
    await expect(this.plugins.plugin(plugin)).toBeVisible();
    await expect(this.plugins.plugin(plugin).getByRole("button", { name: /remove/i })).toHaveCount(0);
  }

  /** Restarts for the waiting change and opens the plugins page again. */
  async restart(): Promise<void> {
    await this.plugins.restartNow();
    await this.open();
  }

  #versions(plugin: string): Locator {
    return this.plugins.plugin(plugin).getByRole("list", { name: "Versions" });
  }
}
