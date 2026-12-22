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

export type UserSettingsPatch = Partial<UserSettings>;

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

/** A named, saved set of tabs, shared across devices. */
export interface TabSet {
  readonly id: string;
  readonly ownerId: UserId;
  readonly name: string;
  /** Tab locations of the two panels, in order. */
  readonly panels: readonly [readonly VfsPath[], readonly VfsPath[]];
  /** Milliseconds since the Unix epoch. */
  readonly updatedAt: number;
  /** Grows by one on every save, starting at 1 (D2). */
  readonly revision: number;
}

/** A bookmarked folder (brief 11.7 item 2), shown on the "Bookmarks" page with roots and tab sets. */
export interface Bookmark {
  readonly path: VfsPath;
  /** Shown instead of the folder name when set. */
  readonly label?: string;
}
