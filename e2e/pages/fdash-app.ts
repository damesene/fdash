import { type Download, expect, type Locator, type Page } from "@playwright/test";
import { ConflictDialog, FileActionDialog } from "./file-dialogs.ts";
import { FilePanel } from "./file-panel.ts";
import { JobsDrawer } from "./jobs-drawer.ts";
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
  readonly jobs: JobsDrawer;
  readonly fileDialog: FileActionDialog;
  readonly conflict: ConflictDialog;

  constructor(page: Page) {
    this.#page = page;
    this.left = new FilePanel(page, "Left");
    this.right = new FilePanel(page, "Right");
    this.settings = new SettingsDialog(page);
    this.jobs = new JobsDrawer(page);
    this.fileDialog = new FileActionDialog(page);
    this.conflict = new ConflictDialog(page);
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

  /**
   * Presses `key` and reports whether the page kept it from the browser (`preventDefault`), so a
   * spec can prove that F3, F5 and F7 never reach their browser defaults. The probe listens last,
   * on `window` in the bubble phase, after the app's own listener.
   */
  async pressIsKeptFromBrowser(key: string): Promise<boolean> {
    await this.#page.evaluate(
      `window.__fdashKept = null; window.addEventListener("keydown", (event) => { window.__fdashKept = event.defaultPrevented; }, { once: true });`,
    );
    await this.#page.keyboard.press(key);
    return (await this.#page.evaluate("window.__fdashKept")) === true;
  }

  /** Runs `action` and returns the download it starts. */
  async download(action: () => Promise<void>): Promise<Download> {
    const download = this.#page.waitForEvent("download");
    await action();
    return download;
  }

  /** The theme the page applies (`system`, `light` or `dark`). */
  async expectTheme(theme: "system" | "light" | "dark"): Promise<void> {
    await expect.poll(() => this.#page.evaluate("document.documentElement.dataset.theme")).toBe(theme);
  }

  /** Focus is back on the Settings button (where it was before the dialog opened). */
  async expectSettingsButtonFocused(): Promise<void> {
    await expect(this.#page.getByRole("button", { name: "Settings" })).toBeFocused();
  }

  async openSettings(): Promise<void> {
    await this.#page.getByRole("button", { name: "Settings" }).click();
  }
}
