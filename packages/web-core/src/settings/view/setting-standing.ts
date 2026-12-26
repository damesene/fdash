import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { type SettingsTarget, sameSetting } from "../settings-sets.ts";
import type { StoredUserSettings } from "../stored-user-settings.ts";
import type { AppSettingRow, SettingValue } from "./setting-row.ts";

/**
 * How a setting stands in the values shown, those for every device or those for the phone (ADR-0053): its value,
 * whether there is something to put back, and what the other values say where the two differ.
 */
export interface SettingStanding<V = SettingValue> {
  readonly value: V;
  /** For the phone: it has a value of its own. Everywhere: it is not the default. */
  readonly changed: boolean;
  readonly other?: { readonly target: SettingsTarget; readonly value: V };
}

/** `own` is the value the phone has, when it has one. */
export function standingIn<V>(
  target: SettingsTarget,
  {
    everywhere,
    initial,
    own,
  }: { readonly everywhere: V; readonly initial: V; readonly own: { readonly value: V } | undefined },
): SettingStanding<V> {
  if (target === "everywhere") {
    return {
      value: everywhere,
      changed: !sameSetting(everywhere, initial),
      ...(own === undefined ? {} : { other: { target: "phone", value: own.value } }),
    };
  }
  return own === undefined
    ? { value: everywhere, changed: false }
    : { value: own.value, changed: true, other: { target: "everywhere", value: everywhere } };
}

/** How a row of the app stands. */
export function appStanding(
  row: AppSettingRow,
  stored: StoredUserSettings,
  target: SettingsTarget,
): SettingStanding {
  const { phone } = stored.sets;
  return standingIn(target, {
    everywhere: row.read(stored.settings),
    initial: row.read(USER_SETTINGS_DEFAULTS),
    // A row reads one value, and the set has it.
    own: row.isIn(phone)
      ? { value: row.read({ ...stored.settings, ...phone } as typeof stored.settings) }
      : undefined,
  });
}
