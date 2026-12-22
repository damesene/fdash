/**
 * Saved tab sets (brief 11.5, M4 plan): the folders of both panels' tabs under a name. A tab
 * showing the roots overview has no folder and is not stored; opening a set replaces the open
 * tabs, and a panel without folders shows the roots overview.
 */
import type { TabSetDto, VfsPathDto } from "@fdash-app/contracts";
import type { TabDefaults, WorkspaceAction, WorkspaceState } from "../../workspace/workspace-state.ts";

export interface TabSetContent {
  readonly panels: readonly [readonly VfsPathDto[], readonly VfsPathDto[]];
}

/** The folders of the open tabs, per panel and in tab order. */
export function tabSetOf(workspace: WorkspaceState): TabSetContent {
  const folders = (index: 0 | 1) =>
    workspace.panels[index].tabs.flatMap((tab) => (tab.location === null ? [] : [tab.location]));
  return { panels: [folders(0), folders(1)] };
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
