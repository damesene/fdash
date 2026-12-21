/**
 * Transitions of the workspace model (brief 11.2): every change of panels, tabs, history, cursor,
 * selection and view options is a `WorkspaceAction` applied by the pure `workspaceReducer`.
 */

import { isParentName } from "../listing/parent-row-name.ts";
import { leaveMounts } from "./mounts.ts";
import { trailAfter } from "./trail.ts";
import {
  canOpenTab,
  createTab,
  type EntryNameDto,
  type PanelIndex,
  type PanelState,
  panelOf,
  type SelectMode,
  type SortSpec,
  sameLocation,
  sameName,
  type TabLocation,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

/** History entries kept per direction; older ones are dropped. */
export const HISTORY_LIMIT = 100;

/**
 * Applies an action. Invariants kept for every reachable state: each panel has at least one tab
 * and at most `MAX_TABS_PER_PANEL` ({@link canOpenTab}), `activeTabId` names a tab of its panel, tab ids are unique across the workspace, a selection has
 * no duplicates and each history direction holds at most {@link HISTORY_LIMIT} entries. An action
 * that would break one (closing the last or a locked tab, a duplicate id, an unknown tab) leaves the
 * state unchanged, and a no-op returns the same object.
 */
export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  return withTrails(state, reduce(state, action));
}

/**
 * Every tab whose folder changed (navigation, Back, Forward, a restore) updates its breadcrumb
 * trail here, in one place, whatever action moved it.
 */
function withTrails(before: WorkspaceState, after: WorkspaceState): WorkspaceState {
  if (after === before) return after;
  const previous = new Map(before.panels.flatMap((panel) => panel.tabs).map((tab) => [tab.id, tab]));
  const follow = (panel: PanelState): PanelState => {
    let changed = false;
    const tabs = panel.tabs.map((tab) => {
      const old = previous.get(tab.id);
      if (old === undefined || old === tab || sameLocation(old.location, tab.location)) return tab;
      // The action set the trail itself (`navigate` with `freshTrail`).
      if (tab.trail !== old.trail) return tab;
      changed = true;
      return { ...tab, trail: trailAfter(old.trail, tab.location) };
    });
    return changed ? { ...panel, tabs } : panel;
  };
  const panels: [PanelState, PanelState] = [follow(after.panels[0]), follow(after.panels[1])];
  return panels[0] === after.panels[0] && panels[1] === after.panels[1] ? after : { ...after, panels };
}

function reduce(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "focusPanel":
      return state.activePanel === action.panel ? state : { ...state, activePanel: action.panel };
    case "openTab": {
      if (panelOf(state, action.id) !== undefined || !canOpenTab(state, action.panel)) return state;
      const tab = {
        ...createTab(action.id, action.location, action.defaults),
        cursor: action.cursor ?? null,
      };
      if (action.background === true) {
        return updatePanel(state, action.panel, (panel) => ({ ...panel, tabs: [...panel.tabs, tab] }));
      }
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
      if (!canOpenTab(state, panelIndex)) return state;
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
          ...(action.freshTrail === true ? { trail: action.location } : {}),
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
    case "setCursor": {
      const move = (tab: TabState): TabState =>
        tab.cursor === action.name ||
        (tab.cursor !== null && action.name !== null && sameName(tab.cursor, action.name))
          ? tab
          : { ...tab, cursor: action.name };
      const { tabId } = action;
      if (tabId === undefined) return updateActiveTab(state, move);
      const panelIndex = panelOf(state, tabId);
      if (panelIndex === undefined) return state;
      return updatePanel(state, panelIndex, (panel) => updateTab(panel, tabId, move));
    }
    case "select": {
      const select = (tab: TabState): TabState => {
        const selection = applySelection(tab.selection, action.names, action.mode);
        return sameNames(selection, tab.selection) ? tab : { ...tab, selection };
      };
      const { tabId } = action;
      if (tabId === undefined) return updateActiveTab(state, select);
      const panelIndex = panelOf(state, tabId);
      if (panelIndex === undefined) return state;
      return updatePanel(state, panelIndex, (panel) => updateTab(panel, tabId, select));
    }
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
    case "leaveMounts":
      return leaveMounts(state, action.roots);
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

/**
 * A selection after a `select` action. The parent row (`..`) is never marked, whichever way it was
 * reached (a key, a click, a paint, Select all): this is the one place that keeps it out.
 */
function applySelection(
  current: readonly EntryNameDto[],
  requested: readonly EntryNameDto[],
  mode: SelectMode,
): readonly EntryNameDto[] {
  const names = requested.filter((name) => !isParentName(name));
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
  return (
    a.length === b.length &&
    a.every((name, index) => {
      const other = b[index];
      return other !== undefined && sameName(name, other);
    })
  );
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
