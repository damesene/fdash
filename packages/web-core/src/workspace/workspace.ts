/**
 * The workspace model (brief 11.2): two panels, each with tabs; each tab shows a folder with its own
 * history, cursor, selection, sort and view options. Pure data and pure transitions: React renders
 * it, commands change it, and it is serialisable for tab sets and for the single layout (M4).
 */
import type { PathSegmentDto, VfsPathDto } from "@fdash/contracts";

export type PanelIndex = 0 | 1;

/** A folder shown in a tab (also inside a mounted archive); `null` is the roots overview. */
export type TabLocation = VfsPathDto | null;

/** An entry name as the core sends it: text, or raw bytes for names that are not valid UTF-8. */
export type EntryNameDto = PathSegmentDto;

export type SortKey = "name" | "ext" | "size" | "mtime";
export interface SortSpec {
  readonly key: SortKey;
  readonly dir: "asc" | "desc";
}
export type ViewMode = "details" | "compact";

/** Options a new tab starts with (from the user's settings). */
export interface TabDefaults {
  readonly sort: SortSpec;
  readonly viewMode: ViewMode;
  readonly showHidden: boolean;
}

export interface TabState {
  readonly id: string;
  readonly location: TabLocation;
  readonly history: { readonly back: readonly TabLocation[]; readonly forward: readonly TabLocation[] };
  /** Names of selected entries, in selection order, without duplicates. */
  readonly selection: readonly EntryNameDto[];
  /** Name of the entry under the cursor; `null` before the listing is shown or when it is empty. */
  readonly cursor: EntryNameDto | null;
  readonly sort: SortSpec;
  readonly viewMode: ViewMode;
  readonly showHidden: boolean;
  /** A locked tab keeps its folder: navigation from it opens a new tab (commands decide that). */
  readonly locked: boolean;
}

export interface PanelState {
  readonly id: string;
  readonly tabs: readonly TabState[];
  readonly activeTabId: string;
}

export interface WorkspaceState {
  readonly panels: readonly [PanelState, PanelState];
  readonly activePanel: PanelIndex;
}

/** A tab to create: its id and where it starts. */
export interface NewTab {
  readonly id: string;
  readonly location: TabLocation;
}

/** How a selection changes: replace it, add or remove names, or toggle each name. */
export type SelectMode = "replace" | "add" | "remove" | "toggle";

export type WorkspaceAction =
  | { readonly type: "focusPanel"; readonly panel: PanelIndex }
  | {
      readonly type: "openTab";
      readonly panel: PanelIndex;
      readonly id: string;
      readonly location: TabLocation;
      readonly defaults: TabDefaults;
      readonly cursor?: EntryNameDto | null;
    }
  | { readonly type: "closeTab"; readonly tabId: string }
  /** Closes every other unlocked tab of the panel holding `tabId`, which becomes active. */
  | { readonly type: "closeOtherTabs"; readonly tabId: string }
  /** Opens a copy of `tabId` (folder, history, view options; not the lock) right after it. */
  | { readonly type: "duplicateTab"; readonly tabId: string; readonly id: string }
  /**
   * Replaces the tabs of both panels (opening a saved tab set). Each panel gets the tabs given, or
   * one roots overview tab when none; the first tab of each panel becomes its active tab.
   */
  | {
      readonly type: "replaceTabs";
      readonly panels: readonly [readonly NewTab[], readonly NewTab[]];
      readonly emptyIds: readonly [string, string];
      readonly defaults: TabDefaults;
    }
  | { readonly type: "activateTab"; readonly tabId: string }
  /** Shows `location` in the active tab; `cursor` places the cursor (for example on the folder left). */
  | { readonly type: "navigate"; readonly location: TabLocation; readonly cursor?: EntryNameDto | null }
  | { readonly type: "back" }
  | { readonly type: "forward" }
  | { readonly type: "setCursor"; readonly name: EntryNameDto | null }
  | { readonly type: "select"; readonly names: readonly EntryNameDto[]; readonly mode: SelectMode }
  /** Drops selected names that no longer exist (after a listing changed). */
  | { readonly type: "retainSelection"; readonly existing: readonly EntryNameDto[] }
  | { readonly type: "setSort"; readonly sort: SortSpec }
  | { readonly type: "setViewMode"; readonly viewMode: ViewMode }
  | { readonly type: "setShowHidden"; readonly showHidden: boolean }
  /**
   * The user's view defaults changed from `previous` to `next` (settings loaded at startup, or
   * saved): each tab view field still equal to its previous default takes the new one; a field the
   * user changed in that tab (Alt+H, a sort) stays as it is.
   */
  | { readonly type: "applyTabDefaults"; readonly previous: TabDefaults; readonly next: TabDefaults }
  | { readonly type: "setLocked"; readonly tabId: string; readonly locked: boolean }
  | { readonly type: "swapPanels" };

/** History entries kept per direction; older ones are dropped. */
export const HISTORY_LIMIT = 100;

/** Exact comparison of two names (no normalisation; bytes and text never equal). */
export function sameName(a: EntryNameDto, b: EntryNameDto): boolean {
  return typeof a === "string" || typeof b === "string" ? a === b : a.bytes === b.bytes;
}

/** Exact comparison of two locations (same root, mount chain and names). */
export function sameLocation(a: TabLocation, b: TabLocation): boolean {
  if (a === null || b === null) return a === b;
  if (a.rootId !== b.rootId || a.segments.length !== b.segments.length) return false;
  if (!a.segments.every((segment, index) => sameNameAt(segment, b.segments[index]))) return false;
  if (a.mount === undefined || b.mount === undefined) return a.mount === b.mount;
  return a.mount.providerId === b.mount.providerId && sameLocation(a.mount.source, b.mount.source);
}

function sameNameAt(a: EntryNameDto, b: EntryNameDto | undefined): boolean {
  return b !== undefined && sameName(a, b);
}

export function createTab(id: string, location: TabLocation, defaults: TabDefaults): TabState {
  return {
    id,
    location,
    history: { back: [], forward: [] },
    selection: [],
    cursor: null,
    sort: defaults.sort,
    viewMode: defaults.viewMode,
    showHidden: defaults.showHidden,
    locked: false,
  };
}

export const DEFAULT_TAB_DEFAULTS: TabDefaults = {
  sort: { key: "name", dir: "asc" },
  viewMode: "details",
  showHidden: false,
};

export function createWorkspace(
  ids: { readonly panels: readonly [string, string]; readonly tabs: readonly [string, string] },
  defaults: TabDefaults = DEFAULT_TAB_DEFAULTS,
): WorkspaceState {
  return {
    panels: [
      { id: ids.panels[0], tabs: [createTab(ids.tabs[0], null, defaults)], activeTabId: ids.tabs[0] },
      { id: ids.panels[1], tabs: [createTab(ids.tabs[1], null, defaults)], activeTabId: ids.tabs[1] },
    ],
    activePanel: 0,
  };
}

export function activeTab(state: WorkspaceState, panel: PanelIndex = state.activePanel): TabState {
  const panelState = state.panels[panel];
  const tab = panelState.tabs.find((candidate) => candidate.id === panelState.activeTabId);
  if (tab === undefined) {
    throw new Error("Workspace invariant broken: the active tab is not in its panel");
  }
  return tab;
}

/** The panel holding `tabId`, or `undefined`. */
export function panelOf(state: WorkspaceState, tabId: string): PanelIndex | undefined {
  if (state.panels[0].tabs.some((tab) => tab.id === tabId)) return 0;
  if (state.panels[1].tabs.some((tab) => tab.id === tabId)) return 1;
  return undefined;
}

/**
 * Applies an action. Invariants kept for every reachable state: each panel has at least one tab,
 * `activeTabId` names a tab of its panel, tab ids are unique across the workspace, a selection has
 * no duplicates and each history direction holds at most {@link HISTORY_LIMIT} entries. An action
 * that would break one (closing the last or a locked tab, a duplicate id, an unknown tab) leaves the
 * state unchanged, and a no-op returns the same object.
 */
export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "focusPanel":
      return state.activePanel === action.panel ? state : { ...state, activePanel: action.panel };
    case "openTab": {
      if (panelOf(state, action.id) !== undefined) return state;
      const tab = {
        ...createTab(action.id, action.location, action.defaults),
        cursor: action.cursor ?? null,
      };
      return updatePanel({ ...state, activePanel: action.panel }, action.panel, (panel) => ({
        ...panel,
        tabs: [...panel.tabs, tab],
        activeTabId: tab.id,
      }));
    }
    case "closeTab": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      return updatePanel(state, panelIndex, (panel) => {
        const index = panel.tabs.findIndex((tab) => tab.id === action.tabId);
        if (panel.tabs.length <= 1 || panel.tabs[index]?.locked === true) return panel;
        const tabs = panel.tabs.filter((tab) => tab.id !== action.tabId);
        if (panel.activeTabId !== action.tabId) return { ...panel, tabs };
        // The neighbour to the right takes over, or the one to the left at the end.
        const next = tabs[Math.min(index, tabs.length - 1)];
        return next === undefined ? panel : { ...panel, tabs, activeTabId: next.id };
      });
    }
    case "closeOtherTabs": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      const focused = state.activePanel === panelIndex ? state : { ...state, activePanel: panelIndex };
      return updatePanel(focused, panelIndex, (panel) => {
        const tabs = panel.tabs.filter((tab) => tab.id === action.tabId || tab.locked);
        if (tabs.length === panel.tabs.length && panel.activeTabId === action.tabId) return panel;
        return { ...panel, tabs, activeTabId: action.tabId };
      });
    }
    case "duplicateTab": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined || panelOf(state, action.id) !== undefined) return state;
      return updatePanel({ ...state, activePanel: panelIndex }, panelIndex, (panel) => {
        const index = panel.tabs.findIndex((tab) => tab.id === action.tabId);
        const original = panel.tabs[index];
        if (original === undefined) return panel;
        const copy: TabState = { ...original, id: action.id, locked: false };
        const tabs = [...panel.tabs.slice(0, index + 1), copy, ...panel.tabs.slice(index + 1)];
        return { ...panel, tabs, activeTabId: copy.id };
      });
    }
    case "replaceTabs": {
      const ids = [...action.panels[0], ...action.panels[1]].map((tab) => tab.id);
      if (new Set([...ids, ...action.emptyIds]).size !== ids.length + 2) return state;
      const fill = (index: PanelIndex): PanelState => {
        const wanted = action.panels[index];
        const tabs =
          wanted.length > 0
            ? wanted.map((tab) => createTab(tab.id, tab.location, action.defaults))
            : [createTab(action.emptyIds[index], null, action.defaults)];
        const first = tabs[0] ?? createTab(action.emptyIds[index], null, action.defaults);
        return { ...state.panels[index], tabs, activeTabId: first.id };
      };
      return { panels: [fill(0), fill(1)], activePanel: 0 };
    }
    case "activateTab": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      const focused = state.activePanel === panelIndex ? state : { ...state, activePanel: panelIndex };
      return updatePanel(focused, panelIndex, (panel) =>
        panel.activeTabId === action.tabId ? panel : { ...panel, activeTabId: action.tabId },
      );
    }
    case "navigate":
      return updateActiveTab(state, (tab) => {
        if (tab.locked || sameLocation(tab.location, action.location)) return tab;
        return {
          ...tab,
          location: action.location,
          history: { back: pushLimited(tab.history.back, tab.location), forward: [] },
          selection: [],
          cursor: action.cursor ?? null,
        };
      });
    case "back":
      return updateActiveTab(state, (tab) => {
        const previous = tab.history.back.at(-1);
        if (tab.locked || previous === undefined) return tab;
        return {
          ...tab,
          location: previous,
          history: {
            back: tab.history.back.slice(0, -1),
            forward: pushLimited(tab.history.forward, tab.location),
          },
          selection: [],
          cursor: lastSegment(tab.location, previous),
        };
      });
    case "forward":
      return updateActiveTab(state, (tab) => {
        const next = tab.history.forward.at(-1);
        if (tab.locked || next === undefined) return tab;
        return {
          ...tab,
          location: next,
          history: {
            back: pushLimited(tab.history.back, tab.location),
            forward: tab.history.forward.slice(0, -1),
          },
          selection: [],
          cursor: null,
        };
      });
    case "setCursor":
      return updateActiveTab(state, (tab) =>
        tab.cursor === action.name ||
        (tab.cursor !== null && action.name !== null && sameName(tab.cursor, action.name))
          ? tab
          : { ...tab, cursor: action.name },
      );
    case "select":
      return updateActiveTab(state, (tab) => {
        const selection = applySelection(tab.selection, action.names, action.mode);
        return sameNames(selection, tab.selection) ? tab : { ...tab, selection };
      });
    case "retainSelection":
      return updateActiveTab(state, (tab) => {
        const selection = tab.selection.filter((name) =>
          action.existing.some((other) => sameName(name, other)),
        );
        return selection.length === tab.selection.length ? tab : { ...tab, selection };
      });
    case "setSort":
      return updateActiveTab(state, (tab) =>
        tab.sort.key === action.sort.key && tab.sort.dir === action.sort.dir
          ? tab
          : { ...tab, sort: action.sort },
      );
    case "setViewMode":
      return updateActiveTab(state, (tab) =>
        tab.viewMode === action.viewMode ? tab : { ...tab, viewMode: action.viewMode },
      );
    case "setShowHidden":
      return updateActiveTab(state, (tab) =>
        tab.showHidden === action.showHidden ? tab : { ...tab, showHidden: action.showHidden },
      );
    case "applyTabDefaults": {
      const { previous, next } = action;
      const sameSort = (x: SortSpec, y: SortSpec) => x.key === y.key && x.dir === y.dir;
      const apply = (tab: TabState): TabState => {
        const sort = sameSort(tab.sort, previous.sort) ? next.sort : tab.sort;
        const viewMode = tab.viewMode === previous.viewMode ? next.viewMode : tab.viewMode;
        const showHidden = tab.showHidden === previous.showHidden ? next.showHidden : tab.showHidden;
        return sameSort(sort, tab.sort) && viewMode === tab.viewMode && showHidden === tab.showHidden
          ? tab
          : { ...tab, sort, viewMode, showHidden };
      };
      const update = (panel: PanelState): PanelState => {
        const tabs = panel.tabs.map(apply);
        return tabs.every((tab, index) => tab === panel.tabs[index]) ? panel : { ...panel, tabs };
      };
      const [left, right] = state.panels;
      const panels = [update(left), update(right)] as const;
      return panels[0] === left && panels[1] === right ? state : { ...state, panels };
    }
    case "setLocked": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      return updatePanel(state, panelIndex, (panel) =>
        updateTab(panel, action.tabId, (tab) =>
          tab.locked === action.locked ? tab : { ...tab, locked: action.locked },
        ),
      );
    }
    case "swapPanels":
      // Panels keep their ids and positions; their contents change places, and focus stays on the
      // same side.
      return {
        ...state,
        panels: [
          { ...state.panels[1], id: state.panels[0].id },
          { ...state.panels[0], id: state.panels[1].id },
        ],
      };
  }
}

function applySelection(
  current: readonly EntryNameDto[],
  names: readonly EntryNameDto[],
  mode: SelectMode,
): readonly EntryNameDto[] {
  const has = (list: readonly EntryNameDto[], name: EntryNameDto) =>
    list.some((other) => sameName(other, name));
  if (mode === "remove") return current.filter((name) => !has(names, name));
  const result: EntryNameDto[] = mode === "replace" ? [] : [...current];
  for (const name of names) {
    const index = result.findIndex((other) => sameName(other, name));
    if (index === -1) result.push(name);
    else if (mode === "toggle") result.splice(index, 1);
  }
  return result;
}

function sameNames(a: readonly EntryNameDto[], b: readonly EntryNameDto[]): boolean {
  return a.length === b.length && a.every((name, index) => sameNameAt(name, b[index]));
}

function pushLimited(list: readonly TabLocation[], location: TabLocation): readonly TabLocation[] {
  const next = [...list, location];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

/** Going back to a parent places the cursor on the folder just left. */
function lastSegment(from: TabLocation, to: TabLocation): EntryNameDto | null {
  if (from === null || to === null || from.rootId !== to.rootId) return null;
  if (from.segments.length !== to.segments.length + 1) return null;
  const parent = { ...from, segments: from.segments.slice(0, -1) };
  return sameLocation(parent, to) ? (from.segments.at(-1) ?? null) : null;
}

function updatePanel(
  state: WorkspaceState,
  panel: PanelIndex,
  update: (panel: PanelState) => PanelState,
): WorkspaceState {
  const current = state.panels[panel];
  const next = update(current);
  if (next === current) return state;
  const panels: [PanelState, PanelState] = panel === 0 ? [next, state.panels[1]] : [state.panels[0], next];
  return { ...state, panels };
}

function updateTab(panel: PanelState, tabId: string, update: (tab: TabState) => TabState): PanelState {
  const tab = panel.tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined) return panel;
  const next = update(tab);
  return next === tab
    ? panel
    : { ...panel, tabs: panel.tabs.map((candidate) => (candidate === tab ? next : candidate)) };
}

function updateActiveTab(state: WorkspaceState, update: (tab: TabState) => TabState): WorkspaceState {
  return updatePanel(state, state.activePanel, (panel) => updateTab(panel, panel.activeTabId, update));
}
