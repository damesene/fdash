import type { ConflictPolicy, UserId, VfsPath } from "@fdash/domain";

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
}

export type UserSettingsPatch = Partial<UserSettings>;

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
};

/** A named, saved set of tabs, shared across devices. */
export interface TabSet {
  readonly id: string;
  readonly ownerId: UserId;
  readonly name: string;
  /** Tab locations of the two panels, in order. */
  readonly panels: readonly [readonly VfsPath[], readonly VfsPath[]];
  /** Milliseconds since the Unix epoch. */
  readonly updatedAt: number;
}
