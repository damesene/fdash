import type { RouteBody, routes, UserSettingsDto, VfsPathDto } from "@fdash-app/contracts";
import type { DeviceSettings } from "../../layout/device-settings.ts";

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

/** The values the app's own rows read. */
export interface SettingsValues {
  readonly user: UserSettingsDto;
  readonly device: DeviceSettings;
}

/** What one change sends: a part of the user's settings, or of this device's. */
export type SettingsEdit =
  | { readonly target: "user"; readonly patch: RouteBody<typeof routes.updateSettings> }
  | { readonly target: "device"; readonly patch: Partial<DeviceSettings> };

/** A row of the app itself. */
export interface AppSettingRow extends SettingRowModel {
  readonly read: (values: SettingsValues) => SettingValue;
  /** The change that sets the value; `null` for a value the setting cannot have. */
  readonly change: (values: SettingsValues, value: SettingValue) => SettingsEdit | null;
  /** Whether it applies now; one that does not is shown, but cannot be changed. */
  readonly applies: (values: SettingsValues) => boolean;
}
