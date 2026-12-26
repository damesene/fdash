import { expect, type Locator } from "@playwright/test";
import type { SettingsCategory, SettingsDialog } from "./settings-dialog.ts";

/** What the settings say of a change that could not be saved. */
export class UnsavedSettings {
  readonly #settings: SettingsDialog;

  constructor(settings: SettingsDialog) {
    this.#settings = settings;
  }

  get #strip(): Locator {
    return this.#settings.dialog.getByTestId("settings-strip");
  }

  /** What the strip tells of a change that the page does not tell itself. */
  get #problem(): Locator {
    return this.#strip.getByRole("alert");
  }

  get #show(): Locator {
    return this.#strip.getByRole("button", { name: "Show", exact: true });
  }

  get #retry(): Locator {
    return this.#settings.dialog.getByRole("button", { name: "Try again" });
  }

  /** The strip names the setting of another page. */
  async expectElsewhere(name: string): Promise<void> {
    await expect(this.#problem).toHaveText(`Not saved: ${name}Show`);
    await this.#expectFits(this.#show);
  }

  /** The strip says why a change of this page, which has no rows to say it at, is not saved. */
  async expectReason(name: string): Promise<void> {
    await expect(this.#problem).toContainText(`${name}: The settings could not be saved`);
    await this.#expectFits(this.#retry);
  }

  /** The way to the setting that the strip names. */
  async follow(): Promise<void> {
    await this.#show.click();
    await expect(this.#show).toHaveCount(0);
  }

  async tryAgain(): Promise<void> {
    await this.#retry.click();
  }

  /** A field keeps what was typed and is marked as wrong, or is as it should be. */
  async expectField(label: string, value: string, isSaved: boolean): Promise<void> {
    const field = this.#settings.dialog.getByLabel(label, { exact: true });
    await expect(field).toHaveValue(value);
    if (isSaved) await expect(field).not.toHaveAttribute("aria-invalid", "true");
    else await expect(field).toHaveAttribute("aria-invalid", "true");
  }

  /** The category says in the list that something in it is not saved; in one column the list is shown for that. */
  async expectMarkedInList(category: SettingsCategory): Promise<void> {
    const back = this.#settings.dialog.getByRole("button", { name: "Back to the list" });
    if (await back.isVisible()) await back.click();
    await expect(this.#settings.category(category)).toHaveAccessibleDescription(/Not saved/);
  }

  /** The text of the strip is whole, in the strip, and not under its button. */
  async #expectFits(button: Locator): Promise<void> {
    await expect(this.#problem).toBeInViewport({ ratio: 1 });
    await expect(button).toBeInViewport({ ratio: 1 });
    const [text, strip] = await Promise.all([this.#problem.boundingBox(), this.#strip.boundingBox()]);
    if (text === null || strip === null) throw new Error("The strip is not shown");
    expect(text.y).toBeGreaterThanOrEqual(strip.y);
    expect(text.y + text.height).toBeLessThanOrEqual(strip.y + strip.height);
  }
}
