import type { UserSettingsDto, UserSettingsSetDto, VfsPathDto } from "@fdash-app/contracts";
import type { UserSettingsChange } from "../settings-sets.ts";

/** A text of a row: a key of the app's strings, or the words themselves (a plugin's own). */
export type SettingText = { readonly key: string } | { readonly words: string };

/** What a setting holds: a choice's or a field's text, on or off, several texts, a folder or none. */
export type SettingValue = string | boolean | readonly string[] | VfsPathDto | null;

export interface SettingChoice {
  readonly value: string;
  readonly text: SettingText;
}

/** How a setting is changed. */
export type SettingControl =
  | { readonly kind: "choice"; readonly options: readonly SettingChoice[] }
  | { readonly kind: "toggle" }
  | { readonly kind: "text" }
  /** Typed as text; what is no number is refused. */
  | { readonly kind: "number" }
  /** Several texts, one per line. */
  | { readonly kind: "lines" }
  /** Any of the options. */
  | { readonly kind: "choices"; readonly options: readonly SettingChoice[] }
  | { readonly kind: "folder" };

/** One row of a page: everything a frontend needs to draw it, whatever stores the value. */
export interface SettingRowModel {
  /** Unique over all settings, plugins' included. */
  readonly id: string;
  readonly label: SettingText;
  readonly description?: SettingText;
  readonly control: SettingControl;
}

/** A row of the app itself: a part of the user's settings. */
export interface AppSettingRow extends SettingRowModel {
  readonly read: (values: UserSettingsDto) => SettingValue;
  /** What to send so that values that were `values` have `value`; `null` for one the setting cannot have. */
  readonly change: (values: UserSettingsDto, value: SettingValue) => UserSettingsChange | null;
  /** What puts it back: Everywhere to the default, for the phone to the value of Everywhere. */
  readonly back: (values: UserSettingsDto) => UserSettingsChange;
  /** Whether a set has a value of its own for it. */
  readonly isIn: (set: UserSettingsSetDto) => boolean;
  /** Whether it applies now; one that does not is shown, but cannot be changed. */
  readonly applies: (values: UserSettingsDto) => boolean;
}
