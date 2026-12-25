/**
 * The workspace kept per device across reloads (brief 10.5, owner decision 2026-12-20): both
 * panels' tabs with their kind, lock and what the kind keeps (`TabDataCodec`; of a folder its place,
 * cursor and view options), each panel's active tab and the active panel. Tab ids are left out: they are
 * given again on load. The browser keeps it through the `WorkspaceLayoutStore` port (`ports/`); this
 * module defines the stored shape and reads it back.
 */
import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import { decodeTabDefaults } from "../tab-kinds/folder/index.ts";
import type { DecodeContext, TabPlace } from "../tab-kinds/tab-kind.ts";
import { decodeKind, encodeKind, type StoredKind } from "../tab-kinds/tab-questions.ts";
import { isRecord } from "./is-record.ts";
import { shownOf } from "./shown-before.ts";
import { attachAll } from "./tab-detach.ts";
import {
  createTab,
  DEFAULT_TAB_DEFAULTS,
  type DetachedTabState,
  type PanelIndex,
  type PanelState,
  panelOf,
  type TabDefaults,
  type TabState,
  type WorkspaceState,
} from "./workspace-state.ts";

/**
 * Version of the stored form; a change adds a step to {@link MIGRATIONS} that turns the previous
 * version into the next, except until the v1 release: an older layout is not used, and the workspace
 * starts fresh. 2: tabs have a kind, which versions its own `data` (ADR-0038). 3: tabs in windows of
 * their own (`detached`). 4: the order in which a panel showed its tabs (`shownBefore`).
 */
export const WORKSPACE_LAYOUT_SCHEMA_VERSION = 4;

/** A tab: its kind's part and its lock. */
export interface StoredTab extends StoredKind {
  readonly locked: boolean;
}

export interface StoredPanel {
  readonly tabs: readonly StoredTab[];
  /** Index of the active tab in `tabs`. */
  readonly activeTab: number;
  /** Indexes of the tabs shown before it, the last shown first. */
  readonly shownBefore: readonly number[];
}

/** A tab in a window of its own, with the place it goes back to. */
export interface StoredDetachedTab extends StoredTab {
  readonly windowId: string;
  readonly place: TabPlace;
}

/** The stored form (plain JSON). */
export interface StoredWorkspaceLayout {
  readonly schemaVersion: typeof WORKSPACE_LAYOUT_SCHEMA_VERSION;
  readonly activePanel: PanelIndex;
  readonly panels: readonly [StoredPanel, StoredPanel];
  readonly detached: readonly StoredDetachedTab[];
  /**
   * The user's tab defaults the tabs were following when stored: after a reload a tab field still
   * equal to them follows the defaults again, as before the reload (`applyTabDefaults`).
   */
  readonly tabDefaults: TabDefaults;
}

/** What a stored workspace gives back. */
export interface RestoredWorkspace {
  /** The tabs that had windows of their own are tabs of their panels again, as far as there is room. */
  readonly workspace: WorkspaceState;
  readonly tabDefaults: TabDefaults;
  /** Those windows, should they still be open (this one crashed): they are told to close. */
  readonly returnedWindows: readonly string[];
}

export function encodeWorkspaceLayout(
  state: WorkspaceState,
  tabDefaults: TabDefaults,
): StoredWorkspaceLayout {
  const placeOf = (tabId: string): TabPlace | null => {
    const panel = panelOf(state, tabId);
    if (panel === undefined) return null;
    return { panel, index: state.panels[panel].tabs.findIndex((tab) => tab.id === tabId) };
  };
  const panel = (index: PanelIndex): StoredPanel => {
    // Every tab: the reducer keeps a panel within `MAX_TABS_PER_PANEL` (`canOpenTab`).
    const { tabs, activeTabId, shownBefore } = state.panels[index];
    const indexOf = (tabId: string) => tabs.findIndex((tab) => tab.id === tabId);
    return {
      tabs: tabs.map((tab) => ({ ...encodeKind(tab, placeOf), locked: tab.locked })),
      activeTab: Math.max(indexOf(activeTabId), 0),
      shownBefore: shownBefore.map(indexOf),
    };
  };
  return {
    schemaVersion: WORKSPACE_LAYOUT_SCHEMA_VERSION,
    activePanel: state.activePanel,
    panels: [panel(0), panel(1)],
    detached: state.detached.map(({ windowId, tab, slot }) => ({
      ...encodeKind(tab, placeOf),
      locked: tab.locked,
      windowId,
      place: slot,
    })),
    tabDefaults,
  };
}

/** A step from one stored version to a later one. */
type WorkspaceLayoutMigrations = Readonly<
  Record<number, (stored: Record<string, unknown>) => Record<string, unknown>>
>;

/** Steps from each older version to the next. */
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
  const tabDefaults = decodeTabDefaults(layout.tabDefaults, DEFAULT_TAB_DEFAULTS);
  const storedPanels = layout.panels as unknown[];
  // Every stored tab has its id first, as a tab may name another by its place.
  const storedTabs = ([0, 1] as const).map((index) => {
    const raw = storedPanels[index];
    const tabs = isRecord(raw) && Array.isArray(raw.tabs) ? (raw.tabs as unknown[]) : [];
    return tabs.slice(0, MAX_TABS_PER_PANEL).map((tab) => ({ raw: tab, id: ids.newTabId() }));
  });
  const context: DecodeContext = {
    defaults: tabDefaults,
    tabAt: (place) => storedTabs[place.panel]?.[place.index]?.id,
  };
  const panel = (index: PanelIndex): PanelState => {
    const raw = storedPanels[index];
    const entries = (storedTabs[index] ?? []).map((tab) => decodeTab(tab.raw, tab.id, context));
    const tabs = entries.filter((tab) => tab !== undefined);
    const first = tabs[0] ?? createTab(ids.newTabId(), null, tabDefaults);
    // The active tab is counted among the stored tabs; when it could not be read the first is.
    const wanted = isRecord(raw) && typeof raw.activeTab === "number" ? entries[raw.activeTab] : undefined;
    const shown = { tabs: tabs.length === 0 ? [first] : tabs, activeTabId: (wanted ?? first).id };
    const before = isRecord(raw) && Array.isArray(raw.shownBefore) ? (raw.shownBefore as unknown[]) : [];
    const order = before.flatMap((place) => (typeof place === "number" ? (entries[place]?.id ?? []) : []));
    return { id: ids.panels[index], ...shown, shownBefore: shownOf(shown, order) };
  };
  const storedDetached = Array.isArray(layout.detached) ? (layout.detached as unknown[]) : [];
  const detached = storedDetached
    .slice(0, 2 * MAX_TABS_PER_PANEL)
    .map((raw) => decodeDetached(raw, ids.newTabId(), context))
    .filter((entry) => entry !== undefined);
  const workspace = attachAll({
    panels: [panel(0), panel(1)],
    activePanel: layout.activePanel === 1 ? 1 : 0,
    detached,
  });
  return {
    workspace,
    tabDefaults,
    returnedWindows: detached.map((entry) => entry.windowId),
  };
}

function decodeDetached(raw: unknown, id: string, context: DecodeContext): DetachedTabState | undefined {
  const tab = decodeTab(raw, id, context);
  if (tab === undefined || !isRecord(raw) || typeof raw.windowId !== "string") return undefined;
  const place = isRecord(raw.place) ? raw.place : {};
  const index = typeof place.index === "number" ? place.index : MAX_TABS_PER_PANEL;
  return { windowId: raw.windowId, tab, slot: { panel: place.panel === 1 ? 1 : 0, index } };
}

/** `undefined`: the tab cannot be read and is dropped. */
function decodeTab(raw: unknown, id: string, context: DecodeContext): TabState | undefined {
  const kept = isRecord(raw) ? decodeKind(raw, context) : undefined;
  if (!isRecord(raw) || kept === undefined) return undefined;
  return { id, ...kept, locked: raw.locked === true };
}
