import {
  activeTab,
  type EntryNameDto,
  type PanelIndex,
  type TabLocation,
} from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";

/**
 * Shows `location` in a panel's active tab, or in a new tab of that panel when the active one is
 * locked; the panel becomes the active one. Every navigation (keys, breadcrumbs, a typed path) goes
 * through here, so locks behave the same everywhere.
 */
export function navigateIn(
  context: Pick<BrowseContext, "workspace" | "dispatch" | "newTabId">,
  panel: PanelIndex,
  location: TabLocation,
  cursor: EntryNameDto | null = null,
): void {
  const tab = activeTab(context.workspace, panel);
  context.dispatch({ type: "focusPanel", panel });
  if (tab.locked) {
    context.dispatch({
      type: "openTab",
      panel,
      id: context.newTabId(),
      location,
      defaults: { sort: tab.sort, viewMode: tab.viewMode, showHidden: tab.showHidden },
      cursor,
    });
    return;
  }
  context.dispatch({ type: "navigate", location, cursor });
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
  const parent = parentOf(activeTab(context.workspace).location);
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
    const source = location.mount.source;
    const archive = source.segments.at(-1) ?? null;
    return { location: { ...source, segments: source.segments.slice(0, -1) }, cursor: archive };
  }
  return { location: null, cursor: location.rootId };
}
