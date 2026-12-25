/**
 * Between the workspace and the navigation timeline: which folder changes a workspace transition
 * made, and which workspace actions undo or redo one (brief 11.12).
 */
import { parentOf } from "../commands/navigation.ts";
import { folderData, viewOptions } from "../tab-kinds/folder/index.ts";
import {
  activeTab,
  findTab,
  type PanelIndex,
  panelOf,
  sameLocation,
  type TabDefaults,
  type TabLocation,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { FolderNavigation } from "./history-entry.ts";

/** The folder a tab lists (`null`: the roots overview); `undefined` for a tab that lists none. */
function shownFolder(tab: TabState | undefined): TabLocation | undefined {
  return tab === undefined ? undefined : folderData(tab)?.location;
}

/**
 * The folder changes from `before` to `after`: every tab present in both that lists
 * another folder; a tab that lists none makes no change.
 * Opening, closing, switching and moving tabs change no tab's folder, so they make none.
 */
export function folderChanges(
  before: WorkspaceState,
  after: WorkspaceState,
  loadId: string,
): readonly FolderNavigation[] {
  if (before === after) return [];
  const changes: FolderNavigation[] = [];
  for (const panel of after.panels) {
    for (const tab of panel.tabs) {
      const from = shownFolder(findTab(before, tab.id));
      const to = shownFolder(tab);
      if (from !== undefined && to !== undefined && !sameLocation(from, to)) {
        changes.push({ loadId, tabId: tab.id, from, to });
      }
    }
  }
  return changes;
}

/**
 * The actions that undo (`from` again) or redo (`to` again) a folder change. Its tab becomes the
 * active one and moves through its own history when that holds the folder, so Alt+Left and
 * Alt+Right stay in step with the browser's Back and Forward; otherwise it navigates there. A
 * change whose tab was closed, or that an earlier page load made, is replayed in the active tab.
 * A locked tab keeps its folder, and a tab that lists none has nothing to change: the tab of its panel
 * that shows the folder already is activated, so pressing Back again and again piles up no tabs;
 * without one the folder opens in a new tab there.
 */
export function replayActions(
  workspace: WorkspaceState,
  navigation: FolderNavigation,
  direction: "undo" | "redo",
  context: {
    readonly loadId: string;
    readonly newTabId: () => string;
    readonly tabDefaults: TabDefaults;
  },
): readonly WorkspaceAction[] {
  const target = direction === "undo" ? navigation.from : navigation.to;
  const leaving = direction === "undo" ? navigation.to : navigation.from;
  const ownPanel = navigation.loadId === context.loadId ? panelOf(workspace, navigation.tabId) : undefined;
  const panel: PanelIndex = ownPanel ?? workspace.activePanel;
  const tab = ownPanel === undefined ? activeTab(workspace) : findTab(workspace, navigation.tabId);
  if (tab === undefined) return [];
  const activate: WorkspaceAction[] = ownPanel === undefined ? [] : [{ type: "activateTab", tabId: tab.id }];
  return [...activate, ...moveTab(workspace, tab, panel, target, leaving, context)];
}

function moveTab(
  workspace: WorkspaceState,
  tab: TabState,
  panel: PanelIndex,
  target: TabLocation,
  leaving: TabLocation,
  { newTabId, tabDefaults }: { readonly newTabId: () => string; readonly tabDefaults: TabDefaults },
): readonly WorkspaceAction[] {
  const folder = folderData(tab);
  if (folder !== undefined && sameLocation(folder.location, target)) return [];
  const cursor = cursorFor(leaving, target);
  if (tab.locked || folder === undefined) {
    const showing = workspace.panels[panel].tabs.find((other) => {
      const shown = shownFolder(other);
      return shown !== undefined && sameLocation(shown, target);
    });
    if (showing !== undefined) return [{ type: "activateTab", tabId: showing.id }];
    const defaults = folder === undefined ? tabDefaults : viewOptions(folder);
    return [{ type: "openTab", panel, id: newTabId(), location: target, defaults, cursor }];
  }
  const back = folder.history.back.at(-1);
  if (back !== undefined && sameLocation(back, target)) return [{ type: "back" }];
  const forward = folder.history.forward.at(-1);
  if (forward !== undefined && sameLocation(forward, target)) return [{ type: "forward" }];
  return [{ type: "navigate", location: target, cursor }];
}

/** Returning to the parent places the cursor on the folder just left. */
function cursorFor(leaving: TabLocation, target: TabLocation) {
  const parent = parentOf(leaving);
  return parent !== undefined && sameLocation(parent.location, target) ? parent.cursor : null;
}
