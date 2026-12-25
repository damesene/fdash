import { lastTabReplacement, openFolderTab, type TabPlaceContext } from "../commands/tab-place.ts";
import { activeTab, findTab, successorIn, type WorkspaceState } from "../workspace/workspace-state.ts";
import { openerOf } from "./tab-questions.ts";

export type LeaveContext = Pick<
  TabPlaceContext,
  "workspace" | "dispatch" | "newTabId" | "tabDefaults" | "homeFolder" | "noteTabMove"
>;

/**
 * Shows the tab the active one was opened from, else its neighbour, else a new tab on the home folder;
 * the tab that was left stays open.
 */
export function goBack(context: LeaveContext): void {
  const { workspace, dispatch, newTabId, tabDefaults, homeFolder } = context;
  const next = tabBefore(workspace);
  if (next !== undefined) {
    dispatch({ type: "activateTab", tabId: next });
    return;
  }
  openFolderTab(context, {
    panel: workspace.activePanel,
    id: newTabId(),
    location: homeFolder ?? null,
    defaults: tabDefaults,
  });
}

/** Closes the active tab, whose close shows the same one; a locked one is left as {@link goBack} does. */
export function closeOrGoBack(context: LeaveContext): void {
  const { workspace, dispatch } = context;
  const tab = activeTab(workspace);
  if (tab.locked) goBack(context);
  else dispatch({ type: "closeTab", tabId: tab.id, ...lastTabReplacement(context, tab.id) });
}

/** The tab shown when the active one is left: its opener in either panel, else its neighbour. */
function tabBefore(workspace: WorkspaceState): string | undefined {
  const tab = activeTab(workspace);
  const opener = openerOf(tab);
  if (opener !== null && opener !== tab.id && findTab(workspace, opener) !== undefined) return opener;
  const { tabs } = workspace.panels[workspace.activePanel];
  const rest = tabs.filter((each) => each !== tab);
  return successorIn(rest, tabs.indexOf(tab), tab)?.id;
}
