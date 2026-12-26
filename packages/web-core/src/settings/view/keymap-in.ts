import { DEFAULT_DESKTOP_KEYMAP, type KeymapBindings } from "../../keymap/keymap.ts";
import { type EntryChanges, type SettingsTarget, sameSetting } from "../settings-sets.ts";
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

/** What turns the commands changed `before` into those changed `after`: only the commands that differ. */
export function keymapChanges(
  before: KeymapBindings,
  after: KeymapBindings,
): NonNullable<EntryChanges<readonly string[]>> {
  const ids = Object.keys({ ...before, ...after }).filter((id) => !sameSetting(before[id], after[id]));
  return Object.fromEntries(ids.map((id) => [id, after[id] ?? null]));
}
