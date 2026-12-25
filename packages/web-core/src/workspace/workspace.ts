/**
 * Transitions of the workspace model (brief 11.2): every change of panels and tabs is a
 * `WorkspaceAction` applied by the pure `workspaceReducer`. What a tab shows is its kind's: changes of
 * a folder go to `reduceFolder`.
 */
import { type FolderAction, reduceFolder, withFolder } from "../tab-kinds/folder/index.ts";
import { openerOf } from "../tab-kinds/tab-questions.ts";
import { withShownBefore } from "./shown-before.ts";
import { attachAll, attachTab, closeDetached, findDetached, updateDetached } from "./tab-detach.ts";
import { copyTab, moveTab } from "./tab-move.ts";
import { replaceTabs, restoreTabs } from "./tab-replace.ts";
import {
  canOpenTab,
  createTab,
  findTab,
  folderData,
  type PanelIndex,
  type PanelState,
  panelOf,
  type ReplacementTab,
  replacedPanel,
  successorIn,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

/**
 * Applies an action. Invariants kept for every reachable state: each panel has at least one tab
 * and at most `MAX_TABS_PER_PANEL` ({@link canOpenTab}), `activeTabId` names a tab of its panel, tab ids are unique across the workspace, a selection has
 * no duplicates and each history direction holds at most `HISTORY_LIMIT` entries. An action
 * that would break one (closing the last or a locked tab, a duplicate id, an unknown tab) leaves the
 * state unchanged, and a no-op returns the same object.
 */
export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  return withShownBefore(state, applyAction(state, action));
}

function applyAction(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "focusPanel":
      return state.activePanel === action.panel ? state : { ...state, activePanel: action.panel };
    case "openTab": {
      if (panelOf(state, action.id) !== undefined || !canOpenTab(state, action.panel)) return state;
      const tab = createTab(action.id, action.location, action.defaults, action.cursor);
      if (action.background === true) {
        return updatePanel(state, action.panel, (panel) => ({ ...panel, tabs: [...panel.tabs, tab] }));
      }
      return updatePanel({ ...state, activePanel: action.panel }, action.panel, (panel) => ({
        ...panel,
        tabs: [...panel.tabs, tab],
        activeTabId: tab.id,
      }));
    }
    case "addTab": {
      const { panel, index } = action.slot;
      if (panelOf(state, action.id) !== undefined || !canOpenTab(state, panel)) return state;
      const tab: TabState = { id: action.id, ...action.kind, locked: false };
      return updatePanel({ ...state, activePanel: panel }, panel, (current) => {
        const tabs = [...current.tabs.slice(0, index), tab, ...current.tabs.slice(index)];
        return { ...current, tabs, activeTabId: tab.id };
      });
    }
    case "setTabKind": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      return updatePanel(state, panelIndex, (panel) =>
        updateTab(panel, action.tabId, (tab) => ({ ...tab, ...action.kind })),
      );
    }
    case "closeTab":
      return findTab(state, action.tabId)?.locked === true ? state : takeTab(state, action);
    case "detachTab": {
      const panel = panelOf(state, action.tabId);
      const tab = findTab(state, action.tabId);
      if (panel === undefined || tab === undefined || findDetached(state, action.windowId)) return state;
      const left = takeTab(state, action);
      if (left === state) return state;
      const slot = { panel, index: state.panels[panel].tabs.indexOf(tab) };
      return { ...left, detached: [...state.detached, { windowId: action.windowId, tab, slot }] };
    }
    case "setDetachedKind":
      return updateDetached(state, action);
    case "attachTab":
      return attachTab(state, action);
    case "closeDetached":
      return closeDetached(state, action);
    case "attachAll":
      return attachAll(state);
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
    case "moveTab":
      return moveTab(state, action);
    case "copyTab":
      return copyTab(state, action);
    case "replaceTabs":
      return replaceTabs(state, action);
    case "restoreTabs":
      return restoreTabs(state, action);
    case "activateTab": {
      const panelIndex = panelOf(state, action.tabId);
      if (panelIndex === undefined) return state;
      const focused = state.activePanel === panelIndex ? state : { ...state, activePanel: panelIndex };
      return updatePanel(focused, panelIndex, (panel) =>
        panel.activeTabId === action.tabId ? panel : { ...panel, activeTabId: action.tabId },
      );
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
        detached: state.detached.map((entry) => ({
          ...entry,
          slot: { ...entry.slot, panel: entry.slot.panel === 0 ? 1 : 0 },
        })),
      };
    case "navigate":
    case "back":
    case "forward":
    case "setCursor":
    case "select":
    case "retainSelection":
    case "setSort":
    case "setViewMode":
    case "setShowHidden":
    case "applyTabDefaults":
    case "leaveMounts":
      return reduceFolders(state, action);
  }
}

/**
 * Takes a tab out of its panel. When it was the one shown, the panel shows its successor (`successorIn`), and
 * the tab it was opened from is shown and active again, also in the other panel, if the user was here.
 */
function takeTab(
  state: WorkspaceState,
  action: { readonly tabId: string; readonly replacement?: ReplacementTab },
): WorkspaceState {
  const panelIndex = panelOf(state, action.tabId);
  if (panelIndex === undefined) return state;
  const before = state.panels[panelIndex];
  const gone = before.tabs.find((tab) => tab.id === action.tabId);
  if (gone === undefined) return state;
  const closed = updatePanel(state, panelIndex, (panel) => {
    if (panel.tabs.length <= 1) return replacedPanel(state, panel, action.replacement) ?? panel;
    const tabs = panel.tabs.filter((tab) => tab !== gone);
    if (panel.activeTabId !== gone.id) return { ...panel, tabs };
    const next = successorIn(panel, gone);
    return next === undefined ? panel : { ...panel, tabs, activeTabId: next.id };
  });
  if (closed === state || state.activePanel !== panelIndex || before.activeTabId !== gone.id) return closed;
  const opener = openerOf(gone);
  return opener === null ? closed : applyAction(closed, { type: "activateTab", tabId: opener });
}

/** A folder action on the tabs it acts on: every tab, the one it names, or the active one. */
function reduceFolders(state: WorkspaceState, action: FolderAction): WorkspaceState {
  const update = (tab: TabState): TabState => {
    const folder = folderData(tab);
    if (folder === undefined) return tab;
    const data = reduceFolder(folder, action, tab.locked);
    return data === folder ? tab : { ...tab, ...withFolder(data) };
  };
  if (action.type === "applyTabDefaults" || action.type === "leaveMounts") return updateTabs(state, update);
  const named = "tabId" in action ? action.tabId : undefined;
  const panelIndex = named === undefined ? state.activePanel : panelOf(state, named);
  if (panelIndex === undefined) return state;
  return updatePanel(state, panelIndex, (panel) => updateTab(panel, named ?? panel.activeTabId, update));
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

function updateTabs(state: WorkspaceState, update: (tab: TabState) => TabState): WorkspaceState {
  const all = (panel: PanelState): PanelState => {
    const tabs = panel.tabs.map(update);
    return tabs.every((tab, index) => tab === panel.tabs[index]) ? panel : { ...panel, tabs };
  };
  return updatePanel(updatePanel(state, 0, all), 1, all);
}
