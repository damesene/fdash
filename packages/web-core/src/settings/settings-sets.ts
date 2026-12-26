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

/** A change of the user's settings as the core takes it; `null` puts a setting back. */
export type UserSettingsPatch = RouteBody<typeof routes.updateSettings>;

/** The entries of a map to change, `null` for one to put back; `null` alone puts all of them back. */
export type EntryChanges<V> = Readonly<Record<string, V | null>> | null;

/**
 * A change of the user's settings as the user made it: of shortcuts and viewers only the entries it is about. The core
 * takes those maps as a whole ({@link patchToSend}), and what this device knows of the others may be old.
 */
export type UserSettingsChange = Omit<UserSettingsPatch, "keymap" | "defaultViewers"> & {
  readonly keymap?: EntryChanges<readonly string[]>;
  readonly defaultViewers?: EntryChanges<string>;
};

/** A change, or what it is for the settings the core has when it is sent. */
export type SettingsEdit = UserSettingsChange | ((latest: StoredUserSettings) => UserSettingsChange);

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
 * What to send for a change, made on what the core has now. The maps of shortcuts and viewers go out whole: what
 * `target` has of its own, changed. A set takes no entry that Everywhere has as well.
 */
export function patchToSend(
  stored: StoredUserSettings,
  target: SettingsTarget,
  edit: SettingsEdit,
): UserSettingsPatch {
  const change = typeof edit === "function" ? edit(stored) : edit;
  const { settings } = stored;
  const { keymap, defaultViewers, ...sent } = change;
  const isEverywhere = target === "everywhere";
  const own: UserSettingsSetDto = isEverywhere ? settings : stored.sets[target];
  const keysOf = (id: string) => (isEverywhere ? undefined : (settings.keymap[id] ?? defaultKeys(id)));
  const viewerOf = (id: string) => (isEverywhere ? undefined : settings.defaultViewers[id]);
  return {
    ...sent,
    ...(keymap === undefined ? {} : { keymap: withEntries(own.keymap, keymap, keysOf, (keys) => [...keys]) }),
    ...(defaultViewers === undefined
      ? {}
      : { defaultViewers: withEntries(own.defaultViewers, defaultViewers, viewerOf, (viewer) => viewer) }),
  };
}

/** The entries of a map after a change, without a changed one that `base` has as well. */
function withEntries<V, W>(
  own: Readonly<Record<string, W>> | undefined,
  changes: EntryChanges<V>,
  baseOf: (id: string) => W | undefined,
  toStored: (value: V) => W,
): Record<string, W> | null {
  if (changes === null) return null;
  const others = Object.entries(own ?? {}).filter(([id]) => !(id in changes));
  const changed = Object.entries(changes).flatMap(([id, value]): [string, W][] =>
    value === null || sameSetting(value, baseOf(id)) ? [] : [[id, toStored(value)]],
  );
  return Object.fromEntries([...others, ...changed]);
}

/** The settings with a change that is not stored yet, so that it shows before the core has answered. */
export function withChange(
  stored: StoredUserSettings,
  target: SettingsTarget,
  edit: SettingsEdit,
): StoredUserSettings {
  return withPatch(stored, target, patchToSend(stored, target, edit));
}

/** The settings as the core answers them after a patch. */
export function withPatch(
  stored: StoredUserSettings,
  target: SettingsTarget,
  patch: UserSettingsPatch,
): StoredUserSettings {
  const { modules, ...sent } = patch;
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
