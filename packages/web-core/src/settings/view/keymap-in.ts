import { DEFAULT_DESKTOP_KEYMAP, type KeymapBindings } from "../../keymap/keymap.ts";
import type { SettingsTarget, UserSettingsPatch } from "../settings-sets.ts";
import type { StoredUserSettings } from "../stored-user-settings.ts";

/** The shortcuts of one set of values, as the page of shortcuts edits them. */
export interface KeymapIn {
  /** The keys each command has until it is changed here: fdash's own, for the phone those of Everywhere. */
  readonly base: KeymapBindings;
  /** The commands changed here. */
  readonly overrides: KeymapBindings;
  /** Everywhere: the commands the phone has other keys for. */
  readonly phone: KeymapBindings;
}

export function keymapIn({ settings, sets }: StoredUserSettings, target: SettingsTarget): KeymapIn {
  return target === "everywhere"
    ? { base: DEFAULT_DESKTOP_KEYMAP, overrides: settings.keymap, phone: sets.phone.keymap ?? {} }
    : {
        base: { ...DEFAULT_DESKTOP_KEYMAP, ...settings.keymap },
        overrides: sets[target].keymap ?? {},
        phone: {},
      };
}

/** The change that leaves these commands changed in `target`, and no others (`patchToSend` takes it from there). */
export function keymapPatch(
  { settings }: StoredUserSettings,
  target: SettingsTarget,
  overrides: Record<string, string[]>,
): UserSettingsPatch {
  return { keymap: target === "everywhere" ? overrides : { ...settings.keymap, ...overrides } };
}
