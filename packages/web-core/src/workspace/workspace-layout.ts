/**
 * The workspace kept per device across reloads (brief 10.5, owner decision 2026-12-20): both
 * panels' tabs with folder, lock, cursor, sort and view options, each panel's active tab and the
 * active panel. Tab history, selections and tab ids are left out: history would make it large, a
 * selection is short-lived and ids are given again on load. The browser keeps it through the
 * {@link WorkspaceLayoutStore} port; this module defines the stored shape and reads it back.
 */
import { MAX_TABS_PER_PANEL, PathSegmentSchema, VfsPathSchema } from "@fdash/contracts";
import {
  createTab,
  DEFAULT_TAB_DEFAULTS,
  type EntryNameDto,
  type PanelIndex,
  type PanelState,
  type SortKey,
  type SortSpec,
  type TabDefaults,
  type TabLocation,
  type TabState,
  type ViewMode,
  type WorkspaceState,
} from "./workspace-state.ts";

/**
 * Version of the stored form; a change adds a step to {@link MIGRATIONS} that turns the previous
 * version into the next. 1: the first version.
 */
export const WORKSPACE_LAYOUT_SCHEMA_VERSION = 1;

export interface StoredTab {
  readonly location: TabLocation;
  readonly cursor: EntryNameDto | null;
  readonly locked: boolean;
  readonly sort: SortSpec;
  readonly viewMode: ViewMode;
  readonly showHidden: boolean;
}

export interface StoredPanel {
  readonly tabs: readonly StoredTab[];
  /** Index of the active tab in `tabs`. */
  readonly activeTab: number;
}

/** The stored form (plain JSON). */
export interface StoredWorkspaceLayout {
  readonly schemaVersion: typeof WORKSPACE_LAYOUT_SCHEMA_VERSION;
  readonly activePanel: PanelIndex;
  readonly panels: readonly [StoredPanel, StoredPanel];
  /**
   * The user's tab defaults the tabs were following when stored: after a reload a tab field still
   * equal to them follows the defaults again, as before the reload (`applyTabDefaults`).
   */
  readonly tabDefaults: TabDefaults;
}

/**
 * Per-device storage of the workspace. Synchronous, so the first render shows the restored tabs;
 * an implementation that cannot read returns `undefined` and the workspace starts fresh. Saving
 * may be delayed (the browser adapter writes the latest value after a short pause).
 */
export interface WorkspaceLayoutStore {
  load(): unknown;
  save(layout: StoredWorkspaceLayout): void;
}

/** What a stored workspace gives back. */
export interface RestoredWorkspace {
  readonly workspace: WorkspaceState;
  readonly tabDefaults: TabDefaults;
}

export function encodeWorkspaceLayout(
  state: WorkspaceState,
  tabDefaults: TabDefaults,
): StoredWorkspaceLayout {
  const panel = (index: PanelIndex): StoredPanel => {
    // Every tab: the reducer keeps a panel within `MAX_TABS_PER_PANEL` (`canOpenTab`).
    const { tabs, activeTabId } = state.panels[index];
    const active = tabs.findIndex((tab) => tab.id === activeTabId);
    return {
      tabs: tabs.map((tab) => ({
        location: tab.location,
        cursor: tab.cursor,
        locked: tab.locked,
        sort: tab.sort,
        viewMode: tab.viewMode,
        showHidden: tab.showHidden,
      })),
      activeTab: Math.max(active, 0),
    };
  };
  return {
    schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION,
    activePanel: state.activePanel,
    panels: [panel(0), panel(1)],
    tabDefaults,
  };
}

/** A step from one stored version to a later one. */
type WorkspaceLayoutMigrations = Readonly<
  Record<number, (stored: Record<string, unknown>) => Record<string, unknown>>
>;

/** Steps from each older version to the next; empty while there is only version 1. */
const MIGRATIONS: WorkspaceLayoutMigrations = {};

/**
 * Brings a stored value to the current version; `undefined` when it is not one this code reads.
 * Every step must raise `schemaVersion`: a step that does not (a bug) ends the walk with
 * `undefined` instead of looping forever.
 */
export function migrateWorkspaceLayout(
  stored: unknown,
  migrations: WorkspaceLayoutMigrations = MIGRATIONS,
): Record<string, unknown> | undefined {
  if (!isRecord(stored)) return undefined;
  let current = stored;
  while (current.schemaVersion !== WORKSPACE_LAYOUT_SCHEMA_VERSION) {
    const version = current.schemaVersion;
    const step = typeof version === "number" ? migrations[version] : undefined;
    if (step === undefined || typeof version !== "number") return undefined;
    current = step(current);
    if (typeof current.schemaVersion !== "number" || current.schemaVersion <= version) return undefined;
  }
  return current;
}

/**
 * The workspace a stored value describes, with new tab ids from `newTabId`; `undefined` when
 * nothing usable is stored (the workspace then starts as usual). The workspace is a convenience,
 * so damage is mended instead of failing: a tab that cannot be read is dropped, a panel left
 * without tabs shows the roots overview, a field that cannot be read takes its default.
 */
export function restoreWorkspace(
  stored: unknown,
  ids: { readonly panels: readonly [string, string]; readonly newTabId: () => string },
): RestoredWorkspace | undefined {
  const layout = migrateWorkspaceLayout(stored);
  if (layout === undefined || !Array.isArray(layout.panels)) return undefined;
  const tabDefaults = decodeDefaults(layout.tabDefaults);
  const panel = (index: PanelIndex): PanelState => {
    const raw: unknown = (layout.panels as unknown[])[index];
    const rawTabs = isRecord(raw) && Array.isArray(raw.tabs) ? (raw.tabs as unknown[]) : [];
    const entries = rawTabs
      .slice(0, MAX_TABS_PER_PANEL)
      .map((tab) => decodeTab(tab, tabDefaults))
      .map((tab): TabState | undefined => (tab === undefined ? undefined : { ...tab, id: ids.newTabId() }));
    const tabs = entries.filter((tab) => tab !== undefined);
    const first = tabs[0] ?? createTab(ids.newTabId(), null, tabDefaults);
    // The active tab is counted among the stored tabs; when it could not be read the first is.
    const wanted = isRecord(raw) && typeof raw.activeTab === "number" ? entries[raw.activeTab] : undefined;
    return {
      id: ids.panels[index],
      tabs: tabs.length === 0 ? [first] : tabs,
      activeTabId: (wanted ?? first).id,
    };
  };
  const workspace: WorkspaceState = {
    panels: [panel(0), panel(1)],
    activePanel: layout.activePanel === 1 ? 1 : 0,
  };
  return { workspace, tabDefaults };
}

const SORT_KEYS: readonly SortKey[] = ["name", "ext", "size", "mtime"];
const VIEW_MODES: readonly ViewMode[] = ["details", "compact"];

function decodeTab(raw: unknown, defaults: TabDefaults): Omit<TabState, "id"> | undefined {
  if (!isRecord(raw)) return undefined;
  const location = raw.location === null ? null : VfsPathSchema.safeParse(raw.location);
  if (location !== null && !location.success) return undefined;
  const cursor = PathSegmentSchema.safeParse(raw.cursor);
  const folder = location === null ? null : location.data;
  return {
    location: folder,
    // The breadcrumb trail is not stored: after a reload it starts at the tab's folder.
    trail: folder,
    history: { back: [], forward: [] },
    selection: [],
    cursor: cursor.success ? cursor.data : null,
    sort: decodeSort(raw.sort, defaults.sort),
    viewMode: VIEW_MODES.find((mode) => mode === raw.viewMode) ?? defaults.viewMode,
    showHidden: typeof raw.showHidden === "boolean" ? raw.showHidden : defaults.showHidden,
    locked: raw.locked === true,
  };
}

function decodeDefaults(raw: unknown): TabDefaults {
  if (!isRecord(raw)) return DEFAULT_TAB_DEFAULTS;
  return {
    sort: decodeSort(raw.sort, DEFAULT_TAB_DEFAULTS.sort),
    viewMode: VIEW_MODES.find((mode) => mode === raw.viewMode) ?? DEFAULT_TAB_DEFAULTS.viewMode,
    showHidden: typeof raw.showHidden === "boolean" ? raw.showHidden : DEFAULT_TAB_DEFAULTS.showHidden,
  };
}

function decodeSort(raw: unknown, fallback: SortSpec): SortSpec {
  if (!isRecord(raw)) return fallback;
  const key = SORT_KEYS.find((candidate) => candidate === raw.key);
  const dir = raw.dir === "asc" || raw.dir === "desc" ? raw.dir : undefined;
  return key === undefined || dir === undefined ? fallback : { key, dir };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
