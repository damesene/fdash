/** Keeps each panel's `shownBefore`: which of its tabs were shown before the active one, the last shown first. */
import type { PanelIndex, PanelState, WorkspaceState } from "./workspace-state.ts";

/**
 * `after` with the order in which its panels showed their tabs, `before` being the workspace an action changed.
 * The reducer runs it after every action, so no action has to think of it.
 */
export function withShownBefore(before: WorkspaceState, after: WorkspaceState): WorkspaceState {
  const panels = [panelAfter(before, after, 0), panelAfter(before, after, 1)] as const;
  return panels[0] === after.panels[0] && panels[1] === after.panels[1] ? after : { ...after, panels };
}

function panelAfter(before: WorkspaceState, after: WorkspaceState, index: PanelIndex): PanelState {
  const panel = after.panels[index];
  const previous = before.panels[index];
  if (panel === previous) return panel;
  const shownBefore = shownOf(panel, [previous.activeTabId, ...panel.shownBefore]);
  const same =
    shownBefore.length === panel.shownBefore.length &&
    shownBefore.every((id, place) => id === panel.shownBefore[place]);
  return same ? panel : { ...panel, shownBefore };
}

/** The ids of `order` that are tabs of the panel behind its active one, each once. */
export function shownOf(
  panel: Pick<PanelState, "tabs" | "activeTabId">,
  order: readonly string[],
): readonly string[] {
  const tabs = new Set(panel.tabs.map((tab) => tab.id));
  return [...new Set(order)].filter((id) => tabs.has(id) && id !== panel.activeTabId);
}
