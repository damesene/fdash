/**
 * The command categories feature (owner decision 2026-12-21): plugin commands that name a
 * category are listed in its submenu. The one switch: with `enabled` false no command gets a
 * category, so menus list plugin commands flat and the shortcuts page shows plain titles. To
 * remove the feature, see this folder's `index.ts`.
 */
export interface CommandCategoriesFeature {
  readonly enabled: boolean;
}

export const COMMAND_CATEGORIES_FEATURE: CommandCategoriesFeature = { enabled: true };
