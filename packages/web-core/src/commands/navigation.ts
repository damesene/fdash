import type { VfsPathDto } from "@fdash-app/contracts";
import { folderData, viewOptions } from "../tab-kinds/folder/index.ts";
import {
  activeTab,
  archiveHolder,
  type EntryNameDto,
  listedFolder,
  otherPanel,
  type PanelIndex,
  panelOf,
  type TabLocation,
} from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";
import { openFolderTab } from "./tab-place.ts";

/**
 * Shows `location` in a panel's active tab, or in a new tab of that panel when the active one is
 * locked or lists no folder (a tab of another kind stays what it is); the panel becomes the active one. Every navigation (keys, breadcrumbs, a typed path) goes
 * through here, so locks behave the same everywhere. `freshTrail` drops the deeper folders of the
 * breadcrumb trail when the folder changes (a typed path or a loaded address, owner decision
 * 2026-12-21). A new tab a full panel cannot take is said to the user, and the answer is false.
 */
export function navigateIn(
  context: Pick<BrowseContext, "workspace" | "dispatch" | "newTabId" | "tabDefaults" | "noteTabMove">,
  panel: PanelIndex,
  location: TabLocation,
  cursor: EntryNameDto | null = null,
  options: { readonly freshTrail?: boolean } = {},
): boolean {
  const tab = activeTab(context.workspace, panel);
  context.dispatch({ type: "focusPanel", panel });
  const folder = folderData(tab);
  if (tab.locked || folder === undefined) {
    return openFolderTab(context, {
      panel,
      id: context.newTabId(),
      location,
      defaults: folder === undefined ? context.tabDefaults : viewOptions(folder),
      cursor,
    });
  }
  context.dispatch({
    type: "navigate",
    location,
    cursor,
    ...(options.freshTrail === true ? { freshTrail: true } : {}),
  });
  return true;
}

/** Shows `location` in the active panel ({@link navigateIn}). */
export function go(context: BrowseContext, location: TabLocation, cursor: EntryNameDto | null = null): void {
  navigateIn(context, context.workspace.activePanel, location, cursor);
}

/**
 * Shows the parent of the active tab's folder, cursor on the folder it came from (Backspace, the
 * parent row).
 */
export function goParent(context: BrowseContext): void {
  const parent = parentOf(listedFolder(activeTab(context.workspace)));
  if (parent !== undefined) go(context, parent.location, parent.cursor);
}

/** The parent of a location and the name to put the cursor on. `undefined` in the roots overview. */
export function parentOf(
  location: TabLocation,
): { location: TabLocation; cursor: EntryNameDto | null } | undefined {
  if (location === null) return undefined;
  const last = location.segments.at(-1);
  if (last !== undefined)
    return { location: { ...location, segments: location.segments.slice(0, -1) }, cursor: last };
  if (location.mount !== undefined) {
    // At a mount's root: the folder holding the archive, cursor on the archive (brief 11.2).
    const { folder, archive } = archiveHolder(location.mount.source);
    return { location: folder, cursor: archive };
  }
  return { location: null, cursor: location.rootId };
}

/** Shows a file in its folder, beside the tab that asked for it: in the other panel, or in a tab of its own where one shows. */
export function showFileFrom(
  context: Parameters<typeof navigateIn>[0] & Pick<BrowseContext, "layout">,
  tabId: string,
  file: VfsPathDto,
): boolean {
  const own = panelOf(context.workspace, tabId) ?? context.workspace.activePanel;
  const panel = context.layout === "single" ? own : otherPanel(own);
  const parent = parentOf(file);
  return parent !== undefined && navigateIn(context, panel, parent.location, parent.cursor);
}
