/**
 * The options of the viewer that are switched in the viewer itself and kept as settings of the plugin, so that every open viewer
 * and the settings follow. A switch acts at once and goes back when it cannot be saved.
 */

import type { FramePage } from "@fdash-app/plugin-sdk/web";

/** The fields of `contributes.settings` in the manifest, with their defaults. */
const DEFAULTS = { wordWrap: true, lineNumbers: false } as const;

export type OptionName = keyof typeof DEFAULTS;

type OptionsPage = Pick<FramePage, "settings" | "saveSettings" | "onContext">;
type Settings = Awaited<ReturnType<FramePage["settings"]>>;

export class ViewOptions {
  readonly #page: OptionsPage;
  readonly #values: Record<OptionName, boolean> = { ...DEFAULTS };
  /** How many changes of an option are on their way: until they are there, what fdash says of it is old. */
  readonly #saving = new Map<OptionName, number>();
  onChanged: (name: OptionName, isOn: boolean) => void = () => undefined;
  onNotSaved: (error: unknown) => void = () => undefined;

  constructor(page: OptionsPage) {
    this.#page = page;
    page.onContext(({ settings }) => this.#take(settings));
  }

  /** Asks for what is saved; the defaults hold when fdash does not answer. */
  async load(): Promise<void> {
    this.#take(await this.#page.settings().catch(() => undefined));
  }

  isOn(name: OptionName): boolean {
    return this.#values[name];
  }

  async toggle(name: OptionName): Promise<void> {
    const wanted = !this.#values[name];
    this.#saving.set(name, (this.#saving.get(name) ?? 0) + 1);
    this.#set(name, wanted);
    let saved: Settings;
    try {
      saved = await this.#page.saveSettings({ [name]: wanted });
    } catch (error) {
      if (this.#saving.get(name) === 1) this.#set(name, !wanted);
      this.onNotSaved(error);
    }
    this.#saving.set(name, (this.#saving.get(name) ?? 1) - 1);
    this.#take(saved);
  }

  #take(settings: Settings): void {
    if (settings === undefined) return;
    for (const name of Object.keys(DEFAULTS) as OptionName[]) {
      const value = settings[name];
      if (typeof value === "boolean" && (this.#saving.get(name) ?? 0) === 0) this.#set(name, value);
    }
  }

  #set(name: OptionName, isOn: boolean): void {
    if (this.#values[name] === isOn) return;
    this.#values[name] = isOn;
    this.onChanged(name, isOn);
  }
}
