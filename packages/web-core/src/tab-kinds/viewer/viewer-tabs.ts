/** What is done with viewers' tabs: open, leave, show another file, another viewer. */
import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import { lastTabReplacement, type TabPlaceContext } from "../../commands/tab-place.ts";
import type { Row } from "../../listing/listing-view.ts";
import {
  activeTab,
  allTabs,
  canOpenTab,
  findTab,
  panelOf,
  successorIn,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { type ViewerData, viewerData, withViewer } from "./viewer-kind.ts";

type ViewerTabContext = Pick<TabPlaceContext, "workspace" | "dispatch">;

export interface ShownFileContext extends ViewerTabContext {
  /** The rows a tab listed when it was last shown; `undefined` when it was not shown yet. */
  readonly rowsOfTab: (tabId: string) => readonly Row[] | undefined;
}

/**
 * Shows a file in a viewer: the tab that has it already, wherever it is (plan 3.4), else a new tab
 * right behind the one it was opened from (3.1), or behind the active one when that is gone. A panel
 * that is full says so and opens nothing (3.17). A file that is open already keeps its place.
 */
export function openViewer(
  context: Omit<TabPlaceContext, "tabDefaults" | "homeFolder">,
  file: Omit<ViewerData, "state">,
): void {
  const { workspace, dispatch } = context;
  const text = formatPathText(file.path);
  const open = allTabs(workspace).find((tab) => {
    const shown = viewerData(tab);
    return shown?.viewerId === file.viewerId && formatPathText(shown.path) === text;
  });
  if (open !== undefined) {
    const data = viewerData(open);
    if (data !== undefined && file.opener !== open.id) {
      const kind = withViewer({ ...data, opener: file.opener });
      dispatch({ type: "setTabKind", tabId: open.id, kind });
    }
    dispatch({ type: "activateTab", tabId: open.id });
    return;
  }
  const from = (file.opener === null ? undefined : findTab(workspace, file.opener)) ?? activeTab(workspace);
  const panel = panelOf(workspace, from.id) ?? workspace.activePanel;
  if (!canOpenTab(workspace, panel)) {
    context.noteTabMove?.({ kind: "full", panel });
    return;
  }
  const index = workspace.panels[panel].tabs.findIndex((tab) => tab.id === from.id) + 1;
  const kind = withViewer({ ...file, state: null });
  dispatch({ type: "addTab", id: context.newTabId(), kind, slot: { panel, index } });
}

/**
 * Leaves the active viewer for the tab it was opened from, else its neighbour, else a new tab on
 * the home folder. `close` closes it too, unless it is locked.
 */
export function leaveViewer(
  context: Pick<TabPlaceContext, "workspace" | "dispatch" | "newTabId" | "tabDefaults" | "homeFolder">,
  how: "close" | "keep",
): void {
  const { workspace, dispatch } = context;
  const tab = activeTab(workspace);
  if (viewerData(tab) === undefined) return;
  if (how === "close" && !tab.locked) {
    dispatch({ type: "closeTab", tabId: tab.id, ...lastTabReplacement(context, tab.id) });
    return;
  }
  const next = successorOf(workspace);
  if (next !== undefined) {
    dispatch({ type: "activateTab", tabId: next });
    return;
  }
  dispatch({
    type: "openTab",
    panel: workspace.activePanel,
    id: context.newTabId(),
    location: context.homeFolder ?? null,
    defaults: context.tabDefaults,
  });
}

/** The tab shown when the active one is left: its opener in either panel, else its neighbour. */
function successorOf(workspace: WorkspaceState): string | undefined {
  const tab = activeTab(workspace);
  const opener = viewerData(tab)?.opener ?? null;
  if (opener !== null && opener !== tab.id && findTab(workspace, opener) !== undefined) return opener;
  const { tabs } = workspace.panels[workspace.activePanel];
  const rest = tabs.filter((each) => each !== tab);
  return successorIn(rest, tabs.indexOf(tab), tab)?.id;
}

/**
 * The page of a viewer shows another file of its folder now (OQ-12, frame call `viewer.showing`,
 * checked by `FrameHost`): the tab is named after it, and the cursor of the tab it was opened from
 * moves to it when that tab lists it, so leaving the viewer ends on the last file shown. A file the
 * tab does not list (hidden, filtered out, another folder) leaves the cursor where it is.
 */
export function followShownFile(
  { workspace, dispatch, rowsOfTab }: ShownFileContext,
  tabId: string,
  path: VfsPathDto,
): void {
  const tab = findTab(workspace, tabId);
  const data = tab === undefined ? undefined : viewerData(tab);
  if (data === undefined) return;
  const state = formatPathText(data.path) === formatPathText(path) ? data.state : null;
  dispatch({ type: "setTabKind", tabId, kind: withViewer({ ...data, path, state }) });
  const { opener } = data;
  if (opener === null) return;
  const text = formatPathText(path);
  const row = rowsOfTab(opener)?.find((each) => each.kind === "file" && formatPathText(each.path) === text);
  if (row !== undefined) dispatch({ type: "setCursor", name: row.name, tabId: opener });
}

/** Shows the tab's file in another viewer, in the same tab (plan 3.5). */
export function switchViewer(
  { workspace, dispatch }: ViewerTabContext,
  tabId: string,
  viewerId: string,
): void {
  const tab = findTab(workspace, tabId);
  const data = tab === undefined ? undefined : viewerData(tab);
  if (data === undefined || data.viewerId === viewerId) return;
  dispatch({ type: "setTabKind", tabId, kind: withViewer({ ...data, viewerId, state: null }) });
}

/**
 * The page of `viewerId` says where the user is in `path` (frame call `state.save`): kept with the tab,
 * unless the tab shows another viewer or file by now, whose state this is not.
 */
export function saveViewState(
  { workspace, dispatch }: ViewerTabContext,
  tabId: string,
  { viewerId, path, state }: Pick<ViewerData, "viewerId" | "path" | "state">,
): void {
  const tab = findTab(workspace, tabId);
  const data = tab === undefined ? undefined : viewerData(tab);
  if (data === undefined || data.viewerId !== viewerId) return;
  if (formatPathText(data.path) !== formatPathText(path)) return;
  dispatch({ type: "setTabKind", tabId, kind: withViewer({ ...data, state }) });
}
