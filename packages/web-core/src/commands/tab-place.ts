/**
 * Placing a tab somewhere else (owner decision 2026-12-22): moved or copied to a slot, by a drag of
 * the tab, the keyboard or the tab menu. One function decides and announces it, so every way of
 * moving a tab behaves the same.
 */
import { tabDropOutcome } from "../workspace/tab-move.ts";
import type {
  PanelIndex,
  TabDefaults,
  TabSlot,
  WorkspaceAction,
  WorkspaceState,
} from "../workspace/workspace-state.ts";

/** What the user is told after placing a tab (`position` counts from 1). */
export type TabMoveNote =
  | {
      readonly kind: "moved" | "copied";
      readonly panel: PanelIndex;
      readonly position: number;
      readonly count: number;
    }
  /** The target panel holds the most tabs it may (`MAX_TABS_PER_PANEL`). */
  | { readonly kind: "full"; readonly panel: PanelIndex };

/** What placing a tab needs: the model, new ids and defaults, and the announcement. */
export interface TabPlaceContext {
  readonly workspace: WorkspaceState;
  readonly dispatch: (action: WorkspaceAction) => void;
  readonly newTabId: () => string;
  readonly tabDefaults: TabDefaults;
  readonly noteTabMove?: (note: TabMoveNote) => void;
}

export interface TabPlacement {
  readonly tabId: string;
  readonly slot: TabSlot;
  /** A copy opens there (Ctrl held while dropping); else the tab itself moves. */
  readonly copy: boolean;
}

/**
 * Moves or copies a tab to a slot (web-core `moveTab`, `copyTab`) and announces where it went, or
 * that the target panel is full. A panel whose last tab moves out gets a new tab on the roots
 * overview. Nothing happens when the tab would stay where it is.
 */
export function placeTab(context: TabPlaceContext, placement: TabPlacement): void {
  const { workspace, dispatch } = context;
  const outcome = tabDropOutcome(workspace, placement.tabId, placement.slot, placement.copy);
  if (outcome.kind === "none") return;
  if (outcome.kind === "full") {
    context.noteTabMove?.({ kind: "full", panel: outcome.panel });
    return;
  }
  const { slot } = outcome;
  let placedId = placement.tabId;
  if (outcome.kind === "copy") {
    placedId = context.newTabId();
    dispatch({ type: "copyTab", tabId: placement.tabId, id: placedId, slot });
  } else {
    const emptyTab = { id: context.newTabId(), defaults: context.tabDefaults };
    dispatch({ type: "moveTab", tabId: placement.tabId, slot, emptyTab });
  }
  context.noteTabMove?.(noteAfter(workspace, placement, outcome.kind === "copy"));
}

/** Where the tab ends up: its position in the target panel after the move or copy. */
function noteAfter(workspace: WorkspaceState, placement: TabPlacement, copy: boolean): TabMoveNote {
  const { slot } = placement;
  const tabs = workspace.panels[slot.panel].tabs;
  const from = tabs.findIndex((tab) => tab.id === placement.tabId);
  const stays = !copy && from !== -1;
  const index = Math.max(0, Math.min(slot.index, tabs.length));
  const position = (stays && from < index ? index - 1 : index) + 1;
  const count = stays ? tabs.length : tabs.length + 1;
  return { kind: copy ? "copied" : "moved", panel: slot.panel, position, count };
}
