import {
  type FormValuesDto,
  type RouteBody,
  type routes,
  type SettingsSet,
  USER_SETTINGS_DEFAULTS,
  type UserSettingsDto,
  type UserSettingsSetDto,
} from "@fdash-app/contracts";
import { DEFAULT_DESKTOP_KEYMAP } from "../keymap/keymap.ts";
import { type DeviceKind, settingsSetOf } from "./device-kind.ts";
import type { StoredUserSettings } from "./stored-user-settings.ts";

/** A change of the user's settings; `null` puts a setting back. */
export type UserSettingsPatch = RouteBody<typeof routes.updateSettings>;

/** The values a change belongs to: those for every device, or those of a set. */
export type SettingsTarget = "everywhere" | SettingsSet;

/** Where a change made on this kind of device goes when the user did not choose. */
export function settingsTargetOf(kind: DeviceKind): SettingsTarget {
  return settingsSetOf(kind) ?? "everywhere";
}

/** The values that hold in `target`: its own, else those of Everywhere. */
export function valuesIn(stored: StoredUserSettings, target: SettingsTarget): UserSettingsDto {
  const { settings } = stored;
  if (target === "everywhere") return settings;
  const own = stored.sets[target];
  return {
    ...settings,
    ...(own as Partial<UserSettingsDto>),
    keymap: withoutDefaultKeys({ ...settings.keymap, ...own.keymap }),
    defaultViewers: { ...settings.defaultViewers, ...own.defaultViewers },
    modules: { ...settings.modules, ...own.modules },
  };
}

/** The values that hold on this kind of device. */
export function effectiveValues(stored: StoredUserSettings, kind: DeviceKind): UserSettingsDto {
  return valuesIn(stored, settingsTargetOf(kind));
}

/** The settings of a plugin as the core answers them, as far as their values go. */
export interface StoredPluginValues {
  readonly values: FormValuesDto;
  readonly sets: Readonly<Record<SettingsSet, FormValuesDto>>;
}

/** The values of a plugin's settings that hold on this kind of device, without defaults. */
export function effectivePluginValues(stored: StoredPluginValues, kind: DeviceKind): FormValuesDto {
  return pluginValuesIn(stored, settingsTargetOf(kind));
}

/** The values of a plugin's settings that hold in `target`, without defaults. */
export function pluginValuesIn(stored: StoredPluginValues, target: SettingsTarget): FormValuesDto {
  return target === "everywhere" ? stored.values : { ...stored.values, ...stored.sets[target] };
}

/**
 * What to send so that `target` has the values of `patch`. The keys and viewers in a patch are all that shall hold
 * there ({@link valuesIn}, changed); a set takes only the entries that differ from Everywhere. A command with other
 * keys Everywhere and none in the patch has its default ones there. A viewer chosen Everywhere cannot be missing.
 */
export function patchToSend(
  { settings }: StoredUserSettings,
  target: SettingsTarget,
  patch: UserSettingsPatch,
): UserSettingsPatch {
  if (target === "everywhere") return patch;
  const { keymap, defaultViewers } = patch;
  const sent = { ...patch };
  if (keymap != null) {
    const cleared = Object.keys(settings.keymap).filter((id) => !(id in keymap));
    const all = { ...keymap, ...Object.fromEntries(cleared.map((id) => [id, defaultKeys(id)])) };
    sent.keymap = differing(all, settings.keymap);
  }
  if (defaultViewers != null) sent.defaultViewers = differing(defaultViewers, settings.defaultViewers);
  return sent;
}

/** The settings as the core will answer them after the change, so that it shows before the core answers. */
export function withPatch(
  stored: StoredUserSettings,
  target: SettingsTarget,
  patch: UserSettingsPatch,
): StoredUserSettings {
  const { modules, ...sent } = patchToSend(stored, target, patch);
  if (target === "everywhere") {
    const { homeFolder, ...settings } = { ...stored.settings, ...orElse(sent, USER_SETTINGS_DEFAULTS) };
    return {
      ...stored,
      settings: {
        ...settings,
        ...(homeFolder === undefined ? {} : { homeFolder }),
        modules: { ...settings.modules, ...orElse(modules ?? {}, USER_SETTINGS_DEFAULTS.modules) },
      } as UserSettingsDto,
    };
  }
  const own = stored.sets[target];
  const ownModules = changedSet(own.modules ?? {}, modules ?? {}, stored.settings.modules);
  const { modules: _, ...values } = changedSet(own, sent, stored.settings);
  const set = { ...values, ...(isEmptyRecord(ownModules) ? {} : { modules: ownModules }) };
  return { ...stored, sets: { ...stored.sets, [target]: set as UserSettingsSetDto } };
}

/** A set after a change: what is put back, or is what Everywhere has, is not kept. */
function changedSet(
  own: Readonly<Record<string, unknown>>,
  changes: Readonly<Record<string, unknown>>,
  everywhere: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const isKept = ([key, value]: [string, unknown]) =>
    !(key in changes) || (value !== null && !isEmptyRecord(value) && !sameSetting(value, everywhere[key]));
  return Object.fromEntries(Object.entries({ ...own, ...changes }).filter(isKept));
}

/** Whether two values of a setting are the same, whatever the order of their fields. */
export function sameSetting(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && sameSetting(left[key], right[key]))
  );
}

/** The entries that are not the same in `base`. */
function differing<V>(
  values: Readonly<Record<string, V>>,
  base: Readonly<Record<string, V>>,
): Record<string, V> {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameSetting(value, base[key])));
}

/** The values, a `null` replaced by the default. */
function orElse(values: Readonly<Record<string, unknown>>, defaults: object): Record<string, unknown> {
  const fallback = defaults as Readonly<Record<string, unknown>>;
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value ?? fallback[key]]));
}

function isEmptyRecord(value: unknown): boolean {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0
  );
}

const defaultKeys = (commandId: string): string[] => [...(DEFAULT_DESKTOP_KEYMAP[commandId] ?? [])];

/** Keys that are the default ones say nothing: a set has them where Everywhere has others. */
function withoutDefaultKeys(keymap: UserSettingsDto["keymap"]): UserSettingsDto["keymap"] {
  return Object.fromEntries(
    Object.entries(keymap).filter(([commandId, chords]) => !sameSetting(chords, defaultKeys(commandId))),
  );
}
