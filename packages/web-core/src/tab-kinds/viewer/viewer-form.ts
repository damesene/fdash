/** Where viewers are shown: in the panel of their tab, or over the whole window (plan 3.2). */
import type { Layout } from "../../layout/layout-policy.ts";
import { activeTab, type TabState, type WorkspaceState } from "../../workspace/workspace-state.ts";
import { viewerData } from "./viewer-kind.ts";

/** Whether a viewer may cover the window: not in the single layout, where it has the whole width anyway. */
export function offersFullWindow(layout: Layout): boolean {
  return layout === "dual";
}

/** Whether the active viewer covers the window, given that this form is chosen. */
export function coversWindow(layout: Layout, workspace: WorkspaceState, chosen: boolean): boolean {
  return chosen && offersFullWindow(layout) && viewerData(activeTab(workspace)) !== undefined;
}

/** The tabs on screen: each panel's active one, or the one the single layout or a full window shows. */
export function tabsOnScreen(
  layout: Layout,
  workspace: WorkspaceState,
  fullWindow: boolean,
): readonly TabState[] {
  if (layout === "single" || fullWindow) return [activeTab(workspace)];
  return [activeTab(workspace, 0), activeTab(workspace, 1)];
}
