/**
 * Moving the active tab with the keyboard or the tab menu (owner decision 2026-12-22): one place
 * left or right, to the other panel's end, or to a window of its own (ADR-0038). In the single layout left and right walk its one
 * strip, so the first tab of the second panel moves to the end of the first panel and back.
 */
import { DEFAULT_INPUT, offersWindows } from "../layout/layout-policy.ts";
import { isDetachable } from "../tab-kinds/tab-questions.ts";
import { stripTabIds } from "../workspace/single-layout.ts";
import { activeTab, type PanelIndex, panelOf, type TabSlot } from "../workspace/workspace-state.ts";
import type { BrowseCommand, BrowseContext } from "./browse-context.ts";
import { placeTab } from "./tab-place.ts";

const other = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

/** The slot one step (`-1` left, `1` right) from the active tab, or `null` at the strip's end. */
function stepSlot(context: BrowseContext, step: -1 | 1): TabSlot | null {
  const { workspace } = context;
  const tab = activeTab(workspace);
  const panel = workspace.activePanel;
  const tabs = workspace.panels[panel].tabs;
  const index = tabs.findIndex((candidate) => candidate.id === tab.id);
  const target = index + step;
  if (target >= 0 && target < tabs.length) return { panel, index: step === 1 ? target + 1 : target };
  if (context.layout !== "single") return null;
  // The single layout's strip continues into the other panel's tabs across the separator.
  const strip = stripTabIds(workspace);
  const neighbour = strip[strip.indexOf(tab.id) + step];
  const neighbourPanel = neighbour === undefined ? undefined : panelOf(workspace, neighbour);
  if (neighbourPanel === undefined || neighbourPanel === panel) return null;
  return { panel: neighbourPanel, index: step === 1 ? 0 : workspace.panels[neighbourPanel].tabs.length };
}

function moveBy(step: -1 | 1): BrowseCommand {
  const side = step === 1 ? "Right" : "Left";
  return {
    id: `tab.move${side}`,
    titleKey: `commands.tab.move${side}`,
    icon: step === 1 ? "moveTabRight" : "moveTabLeft",
    isEnabled: (context) => stepSlot(context, step) !== null,
    run: (context) => {
      const slot = stepSlot(context, step);
      if (slot !== null) placeTab(context, { tabId: activeTab(context.workspace).id, slot, copy: false });
    },
  };
}

export const TAB_MOVE_COMMANDS: readonly BrowseCommand[] = [
  moveBy(-1),
  moveBy(1),
  {
    id: "tab.moveToOther",
    titleKey: "commands.tab.moveToOther",
    icon: "moveTabToOther",
    // A full other panel is refused with a message (`placeTab`), so the command stays enabled.
    run: (context) => {
      const { workspace } = context;
      const panel = other(workspace.activePanel);
      const slot = { panel, index: workspace.panels[panel].tabs.length };
      placeTab(context, { tabId: activeTab(workspace).id, slot, copy: false });
    },
  },
  {
    // Listed only where it can run: never on touch, nor for a tab whose kind cannot have a window.
    id: "tab.detach",
    titleKey: "commands.tab.detach",
    icon: "detachTab",
    isEnabled: ({ workspace, input, detachTab }) =>
      detachTab !== undefined && offersWindows(input ?? DEFAULT_INPUT) && isDetachable(activeTab(workspace)),
    run: ({ workspace, detachTab }) => detachTab?.(activeTab(workspace).id),
  },
];
