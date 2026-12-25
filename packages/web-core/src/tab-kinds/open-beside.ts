/** Where a tab opened from another one goes: one rule for viewers and plugins' pages (owner decision 2026-12-25). */
import type { TabPlaceContext } from "../commands/tab-place.ts";
import type { Layout } from "../layout/layout-policy.ts";
import {
  canOpenTab,
  otherPanel,
  panelOf,
  type TabState,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { KindTab } from "./tab-kind.ts";

export interface OpenBesideContext
  extends Pick<TabPlaceContext, "workspace" | "dispatch" | "newTabId" | "noteTabMove"> {
  readonly layout: Layout;
}

/**
 * Opens a tab from the tab `from`, shown and active: at the end of the panel opposite it, so what it was
 * opened from stays in view, and in the single layout, which shows one tab, right behind it. A panel
 * that is full says so, opens nothing and the answer is false: never another place without a word.
 */
export function openBeside(context: OpenBesideContext, from: TabState, kind: KindTab): boolean {
  const { workspace, dispatch } = context;
  const slot = slotBeside(workspace, from, context.layout);
  if (!canOpenTab(workspace, slot.panel)) {
    context.noteTabMove({ kind: "full", panel: slot.panel });
    return false;
  }
  dispatch({ type: "addTab", id: context.newTabId(), kind, slot });
  return true;
}

function slotBeside(workspace: WorkspaceState, from: TabState, layout: Layout) {
  const own = panelOf(workspace, from.id) ?? workspace.activePanel;
  if (layout === "single") return { panel: own, index: workspace.panels[own].tabs.indexOf(from) + 1 };
  const panel = otherPanel(own);
  return { panel, index: workspace.panels[panel].tabs.length };
}
