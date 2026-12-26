/**
 * The settings a browser kept before they moved to the server (ADR-0053), read once to take them over. Goes before
 * 1.0, with its use in the app.
 *
 * Versions of the form: 1: layout, input, newTabStart. 2: adds density. 3: adds mouseSelection and split. 4: adds
 * touchDrop and lastTouchDrop. 5: adds rightButton. 6: adds thumbnails. 7: replaces thumbnails by the modules'
 * settings (`modules`; version 6's thumbnails choice is not carried over). 8: adds viewerFullWindow. 9: drops it.
 */
import { MODULE_SETTINGS, USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { type SettingsTarget, sameSetting, type UserSettingsPatch } from "../settings/settings-sets.ts";
import type { StoredUserSettings } from "../settings/stored-user-settings.ts";
import { DEFAULT_DEVICE_SETTINGS, DEVICE_SETTING_FIELDS, type DeviceSettings } from "./device-settings.ts";
import { decodeDeviceState, hasOldSettings } from "./device-state.ts";

/**
 * The change that takes this browser's settings over into `target`: what differs from the default and has no value
 * there yet, so the first browser wins. Empty when there is nothing to take over.
 */
export function settingsToTakeOver(
  stored: unknown,
  server: StoredUserSettings,
  target: SettingsTarget,
): UserSettingsPatch {
  const old = decodeDeviceSettings(stored);
  const set = target === "everywhere" ? undefined : server.sets[target];
  const isChosen = (now: unknown, own: unknown, initial: unknown) =>
    set === undefined ? !sameSetting(now, initial) : own !== undefined;
  const values = DEVICE_SETTING_FIELDS.flatMap(({ key }) => {
    const name = key as Exclude<typeof key, "split" | "lastTouchDrop">;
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
  } as UserSettingsPatch;
}

/**
 * Reads the settings of versions 1 to 9; a newer form has none, only the state. Reading never fails: a field that is
 * missing or unknown falls back to its default field by field.
 */
export function decodeDeviceSettings(stored: unknown): DeviceSettings {
  if (!hasOldSettings(stored)) return { ...DEFAULT_DEVICE_SETTINGS, ...decodeDeviceState(stored) };
  const record = stored as Partial<Readonly<Record<keyof DeviceSettings, unknown>>>;
  // Version 1 had no density, versions 1 and 2 no mouse selection and split, versions 1 to 3 no
  // touch drop, versions 1 to 4 no right button, versions 1 to 6 no module settings: their other fields
  // read as before and the missing ones are the defaults.
  // A choice the settings dialog offers reads by the same options (`DEVICE_SETTING_FIELDS`).
  const choices = Object.fromEntries(
    DEVICE_SETTING_FIELDS.flatMap((field) =>
      field.kind === "choice"
        ? [
            [
              field.key,
              pick(
                field.options.map((option) => option.value),
                record[field.key],
                DEFAULT_DEVICE_SETTINGS[field.key] as string,
              ),
            ],
          ]
        : [],
    ),
  );
  return {
    ...DEFAULT_DEVICE_SETTINGS,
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
