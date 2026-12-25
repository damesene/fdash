import { activeTab, type TabState, type WorkspaceState } from "../workspace/workspace-state.ts";
import type { Layout } from "./layout-policy.ts";

/** The tabs on screen: each panel's active one, or the one the single layout shows. */
export function tabsOnScreen(layout: Layout, workspace: WorkspaceState): readonly TabState[] {
  if (layout === "single") return [activeTab(workspace)];
  return [activeTab(workspace, 0), activeTab(workspace, 1)];
}
