/**
 * Replacing and restoring the tabs of both panels (opening a saved tab set and its Undo, owner
 * decision 2026-12-22): the workspace reducer's `replaceTabs` and `restoreTabs`. Locked tabs stay,
 * since a lock means the tab keeps its place.
 */
import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import {
  createTab,
  folderData,
  type PanelIndex,
  type PanelState,
  reservedPlaces,
  sameLocation,
  type TabLocation,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

type ReplaceTabs = Extract<WorkspaceAction, { readonly type: "replaceTabs" }>;
type RestoreTabs = Extract<WorkspaceAction, { readonly type: "restoreTabs" }>;

/**
 * Each panel keeps its locked tabs and gets the new tabs after them, a folder a locked tab shows
 * not twice, up to `MAX_TABS_PER_PANEL`; a panel left without tabs shows the roots overview. The
 * first new tab (else the first locked one) is active, and the first panel has the focus. Ids used
 * twice leave the state unchanged.
 */
export function replaceTabs(state: WorkspaceState, action: ReplaceTabs): WorkspaceState {
  const kept = (index: PanelIndex) => state.panels[index].tabs.filter((tab) => tab.locked);
  const ids = [
    ...[...action.panels[0], ...action.panels[1]].map((tab) => tab.id),
    ...[...kept(0), ...kept(1)].map((tab) => tab.id),
  ];
  if (new Set([...ids, ...action.emptyIds]).size !== ids.length + 2) return state;
  const shows = (tab: TabState, location: TabLocation) => {
    const folder = folderData(tab);
    return folder !== undefined && sameLocation(folder.location, location);
  };
  const fill = (index: PanelIndex): PanelState => {
    const locked = kept(index);
    const added = action.panels[index]
      .filter((tab) => !locked.some((lockedTab) => shows(lockedTab, tab.location)))
      .slice(0, Math.max(0, MAX_TABS_PER_PANEL - locked.length - reservedPlaces(state, index)))
      .map((tab) => createTab(tab.id, tab.location, action.defaults));
    const tabs = [...locked, ...added];
    const active = added[0] ?? tabs[0];
    if (active === undefined) {
      const empty = createTab(action.emptyIds[index], null, action.defaults);
      return { ...state.panels[index], tabs: [empty], activeTabId: empty.id };
    }
    return { ...state.panels[index], tabs, activeTabId: active.id };
  };
  return { ...state, panels: [fill(0), fill(1)], activePanel: 0 };
}

/**
 * Puts back panels saved earlier (the workspace before a tab set opened), keeping the panels' own
 * ids. A tab that is in a window of its own by now stays there. Panels that break an invariant (no tab,
 * an active tab not among them, ids used twice) leave the state unchanged.
 */
export function restoreTabs(state: WorkspaceState, action: RestoreTabs): WorkspaceState {
  const [first, second] = action.panels;
  const panels = [inApp(state, first), inApp(state, second)] as const;
  const ids = [...panels[0].tabs, ...panels[1].tabs].map((tab) => tab.id);
  const valid = panels.every(
    (panel) =>
      panel.tabs.length > 0 &&
      panel.tabs.length <= MAX_TABS_PER_PANEL &&
      panel.tabs.some((tab) => tab.id === panel.activeTabId),
  );
  if (!valid || new Set(ids).size !== ids.length) return state;
  const restore = (index: PanelIndex): PanelState => ({
    ...panels[index],
    id: state.panels[index].id,
  });
  return { ...state, panels: [restore(0), restore(1)], activePanel: action.activePanel };
}

/** The panel without the tabs shown in windows of their own. */
function inApp(state: WorkspaceState, panel: PanelState): PanelState {
  const tabs = panel.tabs.filter((tab) => !state.detached.some((entry) => entry.tab.id === tab.id));
  if (tabs.length === panel.tabs.length) return panel;
  const active = tabs.find((tab) => tab.id === panel.activeTabId) ?? tabs[0];
  return { ...panel, tabs, activeTabId: active?.id ?? panel.activeTabId };
}
