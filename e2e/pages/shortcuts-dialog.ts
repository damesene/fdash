import { expect, type Locator, type Page } from "@playwright/test";

/** The keyboard shortcuts page, opened from the settings dialog. */
export class ShortcutsDialog {
  readonly #page: Page;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  }

  /** A command's row, by its title ("Copy", "Copy to clipboard"). */
  row(title: string): Locator {
    return this.dialog.getByRole("group", { name: title, exact: true });
  }

  /** A group of commands ("Navigation", "Files", ...). */
  group(name: string): Locator {
    return this.dialog.getByRole("group", { name, exact: true });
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
    await this.row(title).getByRole("button", { name: "Reset", exact: true }).click();
  }

  async resetAll(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Reset all" }).click();
  }

  async search(text: string): Promise<void> {
    await this.dialog.getByRole("searchbox", { name: "Search commands or keys" }).fill(text);
  }

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save" }).click();
    await expect(this.dialog).toBeHidden();
  }

  /** Leaves the page without saving. */
  async cancel(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(this.dialog).toBeHidden();
  }
}
