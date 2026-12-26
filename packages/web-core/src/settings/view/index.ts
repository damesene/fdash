/**
 * What the window of the settings shows, as data (docs/progress/settings-plan.md): its categories, the rows of the
 * app and of plugins, what a change sends, and the search. No drawing, so another frontend needs only that.
 */
export { type KeymapIn, keymapChanges, keymapIn } from "./keymap-in.ts";
export {
  type PluginKeyRow,
  type PluginRows,
  type PluginSettingChange,
  type PluginSettingRow,
  pluginRows,
  pluginSettingChange,
} from "./plugin-setting-rows.ts";
export { SETTINGS_CATEGORIES, type SettingsCategory, type SettingsCategoryId } from "./setting-category.ts";
export type {
  AppSettingRow,
  SettingChoice,
  SettingControl,
  SettingRowModel,
  SettingText,
  SettingValue,
} from "./setting-row.ts";
export { SETTINGS_SECTIONS, type SettingsSection } from "./setting-rows.ts";
export { appStanding, type SettingStanding } from "./setting-standing.ts";
export { type SettingsSearchEntry, type SettingsSearchHit, searchSettings } from "./settings-search.ts";
export { viewerRows } from "./viewer-rows.ts";
