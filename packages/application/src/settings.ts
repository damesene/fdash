import type { ConflictPolicy, VfsPath } from "@fdash-app/domain";

export type SortKey = "name" | "ext" | "size" | "mtime";
export type SortDirection = "asc" | "desc";
export type ViewMode = "details" | "compact";

/**
 * Personal settings of one user. Layout and input overrides are per device and live in browser
 * storage, not here.
 */
export interface UserSettings {
  readonly theme: "system" | "light" | "dark";
  readonly dateFormat: "locale" | "iso";
  readonly sizeFormat: "binary" | "decimal";
  /** Keymap overrides: command id → key chords. Commands not listed use the default keymap. */
  readonly keymap: Readonly<Record<string, readonly string[]>>;
  readonly defaultConflictPolicy: ConflictPolicy;
  /** Where a new tab starts: the home folder or a copy of the current folder. */
  readonly newTabLocation: "home" | "current";
  readonly defaultViewMode: ViewMode;
  readonly defaultSort: { readonly key: SortKey; readonly dir: SortDirection };
  readonly showHidden: boolean;
  /** Home folder; when absent the first root is used. */
  readonly homeFolder?: VfsPath;
  /**
   * The phone's action bar as the user ordered it: command ids for browsing and for selection
   * mode; an empty list is the default order. The web app interprets the ids.
   */
  readonly actionBar: ActionBarOrder;
  /** The viewer chosen per extension (`.log` to a viewer id); the web app interprets the ids. */
  readonly defaultViewers: Readonly<Record<string, string>>;
}

export interface ActionBarOrder {
  readonly browsing: readonly string[];
  readonly selection: readonly string[];
}

/** Settings to change; `homeFolder: null` removes the home folder (API 5.2.0). */
export type UserSettingsPatch = Partial<Omit<UserSettings, "homeFolder">> & {
  readonly homeFolder?: VfsPath | null;
};

/** The settings after a change: each given key replaces the stored one, a `null` home removes it. */
export function applySettingsPatch(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  const { homeFolder, ...rest } = patch;
  const merged: UserSettings = { ...current, ...rest };
  if (homeFolder === undefined) return merged;
  if (homeFolder !== null) return { ...merged, homeFolder };
  const { homeFolder: _removed, ...withoutHome } = merged;
  return withoutHome;
}

/**
 * User data with its revision (D2, ADR-0019). The revision grows by one on every change; a change
 * names the revision it was based on and fails with `CONFLICT` when the data changed meanwhile, so
 * two devices never overwrite each other silently. 0 means "never stored" (defaults).
 */
export interface Revisioned<T> {
  readonly value: T;
  readonly revision: number;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
};
