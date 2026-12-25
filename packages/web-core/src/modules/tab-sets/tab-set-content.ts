/**
 * Saved tab sets (brief 11.5, M4 plan): the folders of both panels' tabs under a name. A tab
 * showing the roots overview has no folder and is not stored; opening a set replaces the unlocked
 * tabs (owner decision 2026-12-22), and a panel without folders shows the roots overview; adding a
 * set appends its folders that the panel does not show yet.
 */
import { MAX_TABS_PER_PANEL, type TabSetDto, type VfsPathDto } from "@fdash-app/contracts";
import { belongsInTabSets } from "../../tab-kinds/tab-questions.ts";
import {
  type PanelIndex,
  sameLocation,
  type TabDefaults,
  tabFolders,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";

export interface TabSetContent {
  readonly panels: readonly [readonly VfsPathDto[], readonly VfsPathDto[]];
}

/** The folders a panel's tabs give a set, in tab order: only tabs of kinds a set may hold. */
function savedFolders(workspace: WorkspaceState, panel: PanelIndex): VfsPathDto[] {
  return tabFolders(workspace.panels[panel].tabs.filter(belongsInTabSets));
}

/** The folders of the open tabs, per panel and in tab order. */
export function tabSetOf(workspace: WorkspaceState): TabSetContent {
  return { panels: [savedFolders(workspace, 0), savedFolders(workspace, 1)] };
}

/** The action that opens a saved set in place of the open tabs. */
export function openTabSet(
  tabSet: Pick<TabSetDto, "panels">,
  newTabId: () => string,
  defaults: TabDefaults,
): WorkspaceAction {
  const tabs = (paths: readonly VfsPathDto[]) => paths.map((location) => ({ id: newTabId(), location }));
  return {
    type: "replaceTabs",
    panels: [tabs(tabSet.panels[0]), tabs(tabSet.panels[1])],
    emptyIds: [newTabId(), newTabId()],
    defaults,
  };
}

/**
 * The actions that append a set's tabs to both panels, behind the shown tab: a folder already open
 * in the panel (or listed twice in the set) is skipped, and a panel takes no more than
 * `MAX_TABS_PER_PANEL` tabs. Empty when every folder is open already.
 */
export function addTabSet(
  workspace: WorkspaceState,
  tabSet: Pick<TabSetDto, "panels">,
  newTabId: () => string,
  defaults: TabDefaults,
): readonly WorkspaceAction[] {
  const add = (panel: PanelIndex): WorkspaceAction[] => {
    const open = savedFolders(workspace, panel);
    const room = MAX_TABS_PER_PANEL - workspace.panels[panel].tabs.length;
    const added: VfsPathDto[] = [];
    for (const location of tabSet.panels[panel]) {
      if (added.length >= room) break;
      if ([...open, ...added].some((shown) => sameLocation(shown, location))) continue;
      added.push(location);
    }
    return added.map((location) => ({
      type: "openTab",
      panel,
      id: newTabId(),
      location,
      defaults,
      background: true,
    }));
  };
  return [...add(0), ...add(1)];
}
