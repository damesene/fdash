/**
 * The settings a browser kept before they moved to the server (ADR-0053), read once to take them over. Goes before
 * 1.0, with its use in the app.
 *
 * Versions of the form: 1: layout, input, newTabStart. 2: adds density. 3: adds mouseSelection and split. 4: adds
 * touchDrop and lastTouchDrop. 5: adds rightButton. 6: adds thumbnails. 7: replaces thumbnails by the modules'
 * settings (`modules`; version 6's thumbnails choice is not carried over). 8: adds viewerFullWindow. 9: drops it.
 */
import { MODULE_SETTINGS, USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import { type SettingsTarget, sameSetting, type UserSettingsChange } from "../settings/settings-sets.ts";
import type { StoredUserSettings } from "../settings/stored-user-settings.ts";
import { USER_SETTING_FIELDS } from "../settings/user-setting-fields.ts";
import { DEFAULT_DEVICE_STATE, type DeviceState, decodeDeviceState, hasOldSettings } from "./device-state.ts";

/** The settings that were choices in the browser. */
const OLD_KEYS = [
  "layout",
  "input",
  "density",
  "mouseSelection",
  "rightButton",
  "newTabStart",
  "touchDrop",
] as const satisfies readonly (keyof UserSettingsDto)[];
type OldKey = (typeof OLD_KEYS)[number];

/** What a browser kept up to version 9: settings, and the state that stays there. */
export type OldDeviceSettings = Readonly<Pick<UserSettingsDto, OldKey | "modules">> & DeviceState;

export const DEFAULT_OLD_SETTINGS: OldDeviceSettings = {
  ...(Object.fromEntries(OLD_KEYS.map((key) => [key, USER_SETTINGS_DEFAULTS[key]])) as Pick<
    UserSettingsDto,
    OldKey
  >),
  ...DEFAULT_DEVICE_STATE,
  modules: {},
};

/**
 * The change that takes this browser's settings over into `target`: what differs from the default and has no value
 * there yet, so the first browser wins. Empty when there is nothing to take over.
 */
export function settingsToTakeOver(
  stored: unknown,
  server: StoredUserSettings,
  target: SettingsTarget,
): UserSettingsChange {
  const old = decodeDeviceSettings(stored);
  const set = target === "everywhere" ? undefined : server.sets[target];
  const isChosen = (now: unknown, own: unknown, initial: unknown) =>
    set === undefined ? !sameSetting(now, initial) : own !== undefined;
  const values = OLD_KEYS.flatMap((name) => {
    const initial = USER_SETTINGS_DEFAULTS[name];
    return sameSetting(old[name], initial) || isChosen(server.settings[name], set?.[name], initial)
      ? []
      : [[name, old[name]]];
  });
  const modules = Object.entries(MODULE_SETTINGS).filter(
    ([name, setting]) =>
      old.modules[name] !== undefined &&
      old.modules[name] !== setting.default &&
      !isChosen(server.settings.modules[name], set?.modules?.[name], setting.default),
  );
  return {
    ...Object.fromEntries(values),
    ...(modules.length === 0
      ? {}
      : { modules: Object.fromEntries(modules.map(([name]) => [name, old.modules[name]])) }),
  } as UserSettingsChange;
}

/**
 * Reads the settings of versions 1 to 9; a newer form has none, only the state. Reading never fails: a field that is
 * missing or unknown falls back to its default field by field.
 */
export function decodeDeviceSettings(stored: unknown): OldDeviceSettings {
  if (!hasOldSettings(stored)) return { ...DEFAULT_OLD_SETTINGS, ...decodeDeviceState(stored) };
  const record = stored as Partial<Readonly<Record<keyof OldDeviceSettings, unknown>>>;
  // Version 1 had no density, versions 1 and 2 no mouse selection and split, versions 1 to 3 no
  // touch drop, versions 1 to 4 no right button, versions 1 to 6 no module settings: their other fields
  // read as before and the missing ones are the defaults.
  // A choice reads by the options the settings offer.
  const choices = Object.fromEntries(
    USER_SETTING_FIELDS.flatMap((field) => {
      const key = OLD_KEYS.find((one) => one === field.key);
      if (key === undefined || field.kind !== "choice") return [];
      const values = field.options.map((option) => option.value);
      return [[key, pick(values, record[key], DEFAULT_OLD_SETTINGS[key])]];
    }),
  );
  return {
    ...DEFAULT_OLD_SETTINGS,
    ...choices,
    ...decodeDeviceState(stored),
    modules: moduleValues(record.modules),
  };
}

/** The modules' values that are booleans under a `<module id>.<key>` name; the rest is dropped. */
function moduleValues(value: unknown): Readonly<Record<string, boolean>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, boolean] =>
        /^[a-z][a-z0-9-]*\.[A-Za-z0-9]+$/.test(entry[0]) && typeof entry[1] === "boolean",
    ),
  );
}

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}
