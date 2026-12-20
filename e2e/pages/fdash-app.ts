import type { Download, Locator, Page } from "@playwright/test";
import { FilePanel } from "./file-panel.ts";
import { SettingsDialog } from "./settings-dialog.ts";

/**
 * Entry point of the page object layer. Specs talk only to page objects; when the UI changes (even
 * its framework, as long as it stays a web UI) only this folder changes (docs/testing.md).
 */
export class FdashApp {
  readonly #page: Page;
  readonly left: FilePanel;
  readonly right: FilePanel;
  readonly settings: SettingsDialog;

  constructor(page: Page) {
    this.#page = page;
    this.left = new FilePanel(page, "Left");
    this.right = new FilePanel(page, "Right");
    this.settings = new SettingsDialog(page);
  }

  async open(path = "/"): Promise<void> {
    await this.#page.goto(path);
    await this.left.list.waitFor();
  }

  /** The application shell, identified by its main heading. */
  get shell(): Locator {
    return this.#page.getByRole("heading", { name: "fdash", level: 1 });
  }

  /** Short notices of the app (settings saved, ...). */
  get notice(): Locator {
    return this.#page.getByRole("banner").getByRole("status");
  }

  /** A button of the function-key bar, by its label ("Copy", "View", ...). */
  functionKey(label: string): Locator {
    return this.#page
      .getByRole("toolbar", { name: "Function keys" })
      .getByRole("button", { name: new RegExp(`\\b${label}$`) });
  }

  /** Presses keys in order, e.g. `press("ArrowDown", "Enter")`. */
  async press(...keys: string[]): Promise<void> {
    for (const key of keys) await this.#page.keyboard.press(key);
  }

  async type(text: string): Promise<void> {
    await this.#page.keyboard.type(text);
  }

  /** Runs `action` and returns the download it starts. */
  async download(action: () => Promise<void>): Promise<Download> {
    const download = this.#page.waitForEvent("download");
    await action();
    return download;
  }

  async openSettings(): Promise<void> {
    await this.#page.getByRole("button", { name: "Settings" }).click();
  }
}
