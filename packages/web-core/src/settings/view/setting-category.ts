/**
 * The categories of the settings (docs/progress/settings-plan.md, section 2), in the order of the list. A new
 * category is one entry here and its strings.
 */
export type SettingsCategoryId =
  "appearance" | "files" | "input" | "shortcuts" | "actionBar" | "fileTypes" | "plugins" | "about";

export interface SettingsCategory {
  readonly id: SettingsCategoryId;
  /** The string key of its name. */
  readonly titleKey: string;
  /** The string key of what it holds, in a few words. */
  readonly hintKey: string;
  /** The name of its icon (ui-kit `Icon`). */
  readonly icon: string;
  /** Not settings of the app itself: a line stands before the first of them. */
  readonly separated?: boolean;
}

function category<const Icon extends string>(
  id: SettingsCategoryId,
  icon: Icon,
  separated = false,
): SettingsCategory & { readonly icon: Icon } {
  return {
    id,
    titleKey: `settings.categories.${id}.title`,
    hintKey: `settings.categories.${id}.hint`,
    icon,
    ...(separated ? { separated } : {}),
  };
}

export const SETTINGS_CATEGORIES = [
  category("appearance", "appearance"),
  category("files", "filesAndTabs"),
  category("input", "layoutAndInput"),
  category("shortcuts", "shortcuts"),
  category("actionBar", "actionBar"),
  category("fileTypes", "fileTypes"),
  category("plugins", "plugins", true),
  category("about", "about"),
] as const;
