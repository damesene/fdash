import { expect, type Locator, type Page } from "@playwright/test";
import { SettingsDialog } from "./settings-dialog.ts";

/** The keyboard shortcuts page of the settings, and its commands among the results of the search. */
export class ShortcutsDialog {
  readonly #page: Page;
  readonly #settings: SettingsDialog;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#settings = new SettingsDialog(page);
    this.dialog = this.#settings.dialog;
  }

  /** A command's row, by its title ("Copy", "Copy to clipboard"). */
  row(title: string): Locator {
    return this.dialog.getByRole("group", { name: title, exact: true });
  }

  /** A group of commands ("Navigation", "Files", ...). */
  group(name: string): Locator {
    return this.dialog.getByRole("region", { name, exact: true });
  }

  /** The chords a command's row shows, in order. */
  async expectChords(title: string, chords: readonly string[]): Promise<void> {
    await expect(this.row(title).getByRole("list", { name: "Keys" }).getByRole("listitem")).toHaveText([
      ...chords,
    ]);
  }

  /** Records `key` (Playwright's key names, `Control+Shift+C`) for a command with "Add shortcut". */
  async record(title: string, key: string): Promise<void> {
    await this.row(title).getByRole("button", { name: "Add shortcut" }).click();
    await expect(this.row(title).getByRole("button", { name: "Press keys…" })).toBeFocused();
    await this.#page.keyboard.press(key);
  }

  /** Starts recording for a command without pressing a key ("Press keys…" is shown). */
  async startRecording(title: string): Promise<void> {
    await this.row(title).getByRole("button", { name: "Add shortcut" }).click();
  }

  get recordingButton(): Locator {
    return this.dialog.getByRole("button", { name: "Press keys…" });
  }

  /** The row's message about the last recorded chord (a conflict or a refused chord). */
  message(title: string): Locator {
    return this.row(title).getByRole("alert");
  }

  /** Answers the row's conflict: "Replace" moves the chord here, "Cancel" keeps things as they were. */
  async answerConflict(title: string, answer: "Replace" | "Cancel"): Promise<void> {
    await this.message(title).getByRole("button", { name: answer }).click();
  }

  async removeChord(title: string, chord: string): Promise<void> {
    await this.row(title)
      .getByRole("button", { name: `Remove ${chord}` })
      .click();
  }

  async reset(title: string): Promise<void> {
    await this.row(title)
      .getByRole("button", { name: new RegExp(`^Reset ${title} to `) })
      .click();
  }

  async resetAll(): Promise<void> {
    await this.dialog.getByRole("button", { name: /^(Reset all|Same as Everywhere)$/ }).click();
  }

  /** Searches the settings, which finds commands by their titles and keys; "" shows the page again. */
  async search(text: string): Promise<void> {
    if (text === "") {
      await this.#settings.search.fill("");
      await this.#settings.openShortcuts();
    } else await this.#settings.find(text);
  }

  /** The changes are stored; the page stays. */
  async save(): Promise<void> {
    await this.#settings.expectSaved();
  }
}
