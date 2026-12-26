/** The user's settings: which values hold where (ADR-0053), and what the settings dialog edits, as data. */
export { type DeviceKind, type DeviceScreen, deviceKind, settingsSetOf } from "./device-kind.ts";
export { type EditInTurn, editsInTurn } from "./edits-in-turn.ts";
export {
  type ChoiceField,
  type SettingField,
  type SettingOption,
  settingValue,
  type ToggleField,
  withSettingValue,
} from "./setting-field.ts";
export { decodeSettingsCopy, encodeSettingsCopy, type SettingsCopy } from "./settings-copy.ts";
export {
  type EntryChanges,
  effectivePluginValues,
  effectiveValues,
  patchToSend,
  pluginValuesIn,
  type SettingsEdit,
  type SettingsTarget,
  sameSetting,
  settingsTargetOf,
  type UserSettingsChange,
  type UserSettingsPatch,
  valuesIn,
  withChange,
  withPatch,
} from "./settings-sets.ts";
export type { StoredUserSettings } from "./stored-user-settings.ts";
export { USER_SETTING_FIELDS } from "./user-setting-fields.ts";
export * from "./view/index.ts";
