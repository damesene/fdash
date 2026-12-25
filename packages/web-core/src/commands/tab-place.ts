/**
 * Placing a tab somewhere else (owner decision 2026-12-22): moved or copied to a slot, by a drag of
 * the tab, the keyboard or the tab menu. One function decides and announces it, so every way of
 * moving a tab behaves the same.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import { tabDropOutcome } from "../workspace/tab-move.ts";
import {
  canOpenTab,
  type PanelIndex,
  panelOf,
  type ReplacementTab,
  type TabDefaults,
  type TabSlot,
  type WorkspaceAction,
  type WorkspaceState,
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
  /** The user's home folder (settings); `null` or absent while none is set. */
  readonly homeFolder?: VfsPathDto | null;
  readonly noteTabMove: (note: TabMoveNote) => void;
}

export interface TabPlacement {
  readonly tabId: string;
  readonly slot: TabSlot;
  /** A copy opens there (Ctrl held while dropping); else the tab itself moves. */
  readonly copy: boolean;
}

/**
 * Opens a folder's tab, or tells the user that the panel takes no more tabs; answers whether it opened.
 * Whatever may meet a full panel opens its tab here, so that it never does nothing without a word.
 */
export function openFolderTab(
  context: Pick<TabPlaceContext, "workspace" | "dispatch" | "noteTabMove">,
  tab: Omit<Extract<WorkspaceAction, { readonly type: "openTab" }>, "type">,
): boolean {
  if (!canOpenTab(context.workspace, tab.panel)) {
    context.noteTabMove({ kind: "full", panel: tab.panel });
    return false;
  }
  context.dispatch({ type: "openTab", ...tab });
  return true;
}

/**
 * The tab a panel gets when its last tab, `tabId`, is closed or moved out (owner decision
 * 2026-12-22): a new tab on the home folder, or on the roots overview while no home is set; none
 * (`{}`) while the panel has other tabs. The one place the close command and placing a tab take it
 * from, spread into their action.
 */
export function lastTabReplacement(
  context: Pick<TabPlaceContext, "workspace" | "newTabId" | "tabDefaults" | "homeFolder">,
  tabId: string,
): { readonly replacement?: ReplacementTab } {
  const panel = panelOf(context.workspace, tabId);
  if (panel === undefined || context.workspace.panels[panel].tabs.length > 1) return {};
  const location = context.homeFolder ?? null;
  return { replacement: { id: context.newTabId(), location, defaults: context.tabDefaults } };
}

/**
 * Moves or copies a tab to a slot (web-core `moveTab`, `copyTab`) and announces where it went, or
 * that the target panel is full. A panel whose last tab moves out gets a new tab on the home folder
 * (`lastTabReplacement`). Nothing happens when the tab would stay where it is.
 */
export function placeTab(context: TabPlaceContext, placement: TabPlacement): void {
  const { workspace, dispatch } = context;
  const outcome = tabDropOutcome(workspace, placement.tabId, placement.slot, placement.copy);
  if (outcome.kind === "none") return;
  if (outcome.kind === "full") {
    context.noteTabMove({ kind: "full", panel: outcome.panel });
    return;
  }
  const { slot } = outcome;
  let placedId = placement.tabId;
  if (outcome.kind === "copy") {
    placedId = context.newTabId();
    dispatch({ type: "copyTab", tabId: placement.tabId, id: placedId, slot });
  } else {
    const tabId = placement.tabId;
    dispatch({ type: "moveTab", tabId, slot, ...lastTabReplacement(context, tabId) });
  }
  context.noteTabMove(noteAfter(workspace, placement, outcome.kind === "copy"));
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
