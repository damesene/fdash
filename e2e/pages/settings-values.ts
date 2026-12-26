import { expect, type Locator } from "@playwright/test";
import type { SettingsDialog } from "./settings-dialog.ts";

/** The two sets of values: those of every device, and what differs from them on phones. */
export type ValuesFor = "Everywhere" | "Phone";

/**
 * Which values the settings show and change ("Everywhere | Phone"), what a setting says about the other set, and the
 * way back. `press` is how the specs use it: the mouse on a desktop, a finger on a phone.
 */
export class SettingsValues {
  readonly #settings: SettingsDialog;
  readonly #press: "click" | "tap";

  constructor(settings: SettingsDialog, press: "click" | "tap") {
    this.#settings = settings;
    this.#press = press;
  }

  /** The settings show the values of this set. */
  async expectFor(values: ValuesFor): Promise<void> {
    await expect(this.#set(values)).toBeChecked();
  }

  async showFor(values: ValuesFor): Promise<void> {
    await this.#set(values)[this.#press]();
    await this.expectFor(values);
  }

  /** The arrow keys go to the other set from the chosen one. */
  async showForByKey(from: ValuesFor, key: "ArrowLeft" | "ArrowRight", to: ValuesFor): Promise<void> {
    await this.#set(from).focus();
    await this.#set(from).press(key);
    await this.expectFor(to);
  }

  /** A choice shows this option. */
  async expectChoice(name: string, option: string): Promise<void> {
    await expect(
      this.#settings.choice(name).getByRole("option", { name: option, exact: true }),
    ).toHaveJSProperty("selected", true);
  }

  /** The texts of a choice say this, which its description tells a screen reader too. */
  async expectAbout(name: string, text: string | RegExp): Promise<void> {
    await expect(this.#settings.choice(name)).toHaveAccessibleDescription(text);
  }

  /** The note of a setting that the phone has changed leads to the phone's values. */
  async followNote(text: string): Promise<void> {
    await this.#settings.dialog.getByRole("button", { name: text, exact: true })[this.#press]();
    await this.expectFor("Phone");
  }

  /** Puts a setting back: on the phone to the value of Everywhere, there to the default. */
  async reset(name: string): Promise<void> {
    await this.#reset(name)[this.#press]();
    await this.expectNoReset(name);
  }

  /** Nothing is changed, so there is nothing to put back. */
  async expectNoReset(name: string): Promise<void> {
    await expect(this.#reset(name)).toHaveCount(0);
  }

  #reset(name: string): Locator {
    return this.#settings.dialog.getByRole("button", {
      name: new RegExp(`^Reset ${name} to the (default|value of Everywhere)$`),
    });
  }

  #set(values: ValuesFor): Locator {
    return this.#settings.dialog
      .getByRole("radiogroup", { name: "Values for" })
      .getByRole("radio", { name: values, exact: true });
  }
}
