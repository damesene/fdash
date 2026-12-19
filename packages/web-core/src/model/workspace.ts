/**
 * The workspace model (brief 9): two panels, each with tabs; each tab has a location, a cursor and a
 * selection. Pure data and pure transitions: React renders it, commands change it, and it is
 * serialisable for persisting tab sets.
 */

export type PanelIndex = 0 | 1;

export interface TabLocation {
  readonly rootId: string;
  /** VfsPath text inside the root, always starting with "/". */
  readonly path: string;
}

export interface TabState {
  readonly id: string;
  /** `null` shows the roots overview. */
  readonly location: TabLocation | null;
  /** Name of the entry under the cursor, or `null` when the listing is empty or not loaded. */
  readonly cursor: string | null;
  /** Names of selected entries, in selection order, without duplicates. */
  readonly selection: readonly string[];
}

export interface PanelState {
  readonly tabs: readonly TabState[];
  readonly activeTab: number;
}

export interface WorkspaceState {
  readonly panels: readonly [PanelState, PanelState];
  readonly activePanel: PanelIndex;
}

export type WorkspaceAction =
  | { readonly type: "focusPanel"; readonly panel: PanelIndex }
  | {
      readonly type: "openTab";
      readonly panel: PanelIndex;
      readonly id: string;
      readonly location: TabLocation | null;
    }
  | { readonly type: "closeTab"; readonly panel: PanelIndex; readonly tab: number }
  | { readonly type: "activateTab"; readonly panel: PanelIndex; readonly tab: number }
  | { readonly type: "navigate"; readonly location: TabLocation | null }
  | { readonly type: "setCursor"; readonly name: string | null }
  | { readonly type: "toggleSelection"; readonly name: string }
  | { readonly type: "clearSelection" };

export function createTab(id: string, location: TabLocation | null = null): TabState {
  return { id, location, cursor: null, selection: [] };
}

export function createWorkspace(leftTabId: string, rightTabId: string): WorkspaceState {
  return {
    panels: [
      { tabs: [createTab(leftTabId)], activeTab: 0 },
      { tabs: [createTab(rightTabId)], activeTab: 0 },
    ],
    activePanel: 0,
  };
}

export function activeTab(state: WorkspaceState, panel: PanelIndex = state.activePanel): TabState {
  const panelState = state.panels[panel];
  const tab = panelState.tabs[panelState.activeTab];
  if (tab === undefined) {
    throw new Error("Workspace invariant broken: active tab index out of range");
  }
  return tab;
}

/**
 * Applies an action. Invariants kept for every reachable state: each panel has at least one tab,
 * `activeTab` is in range, and a selection never contains duplicates. Actions that would break an
 * invariant (closing the last tab, an out-of-range index) leave the state unchanged.
 */
export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "focusPanel":
      return state.activePanel === action.panel ? state : { ...state, activePanel: action.panel };
    case "openTab":
      return updatePanel({ ...state, activePanel: action.panel }, action.panel, (panel) => ({
        tabs: [...panel.tabs, createTab(action.id, action.location)],
        activeTab: panel.tabs.length,
      }));
    case "closeTab":
      return updatePanel(state, action.panel, (panel) => {
        if (panel.tabs.length <= 1 || !inRange(action.tab, panel.tabs.length)) {
          return panel;
        }
        const tabs = panel.tabs.filter((_, index) => index !== action.tab);
        const activeIndex =
          action.tab < panel.activeTab || panel.activeTab >= tabs.length
            ? panel.activeTab - 1
            : panel.activeTab;
        return { tabs, activeTab: Math.max(0, activeIndex) };
      });
    case "activateTab":
      return updatePanel({ ...state, activePanel: action.panel }, action.panel, (panel) =>
        inRange(action.tab, panel.tabs.length) ? { ...panel, activeTab: action.tab } : panel,
      );
    case "navigate":
      return updateActiveTab(state, (tab) => ({
        ...tab,
        location: action.location,
        cursor: null,
        selection: [],
      }));
    case "setCursor":
      return updateActiveTab(state, (tab) =>
        tab.cursor === action.name ? tab : { ...tab, cursor: action.name },
      );
    case "toggleSelection":
      return updateActiveTab(state, (tab) => ({
        ...tab,
        selection: tab.selection.includes(action.name)
          ? tab.selection.filter((name) => name !== action.name)
          : [...tab.selection, action.name],
      }));
    case "clearSelection":
      return updateActiveTab(state, (tab) => (tab.selection.length === 0 ? tab : { ...tab, selection: [] }));
  }
}

function inRange(index: number, length: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < length;
}

function updatePanel(
  state: WorkspaceState,
  panel: PanelIndex,
  update: (panel: PanelState) => PanelState,
): WorkspaceState {
  const current = state.panels[panel];
  const next = update(current);
  if (next === current) {
    return state;
  }
  const panels: [PanelState, PanelState] = panel === 0 ? [next, state.panels[1]] : [state.panels[0], next];
  return { ...state, panels };
}

function updateActiveTab(state: WorkspaceState, update: (tab: TabState) => TabState): WorkspaceState {
  return updatePanel(state, state.activePanel, (panel) => {
    const tab = panel.tabs[panel.activeTab];
    if (tab === undefined) {
      return panel;
    }
    const next = update(tab);
    return next === tab
      ? panel
      : { ...panel, tabs: panel.tabs.map((t, index) => (index === panel.activeTab ? next : t)) };
  });
}
