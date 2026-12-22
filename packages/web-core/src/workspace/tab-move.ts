/**
 * Moving and copying tabs (owner decision 2026-12-22: tabs are reordered and moved between panels):
 * the workspace reducer's `moveTab` and `copyTab`, and what a drop of a dragged tab at a slot would
 * do. Generic over the tab: the whole `TabState` moves, whatever kind of tab it is.
 */
import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import {
  createTab,
  findTab,
  type PanelIndex,
  type PanelState,
  panelOf,
  type TabSlot,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

type MoveTab = Extract<WorkspaceAction, { readonly type: "moveTab" }>;
type CopyTab = Extract<WorkspaceAction, { readonly type: "copyTab" }>;

const clampIndex = (index: number, length: number) => Math.max(0, Math.min(Math.trunc(index), length));

function insertAt(tabs: readonly TabState[], index: number, tab: TabState): readonly TabState[] {
  return [...tabs.slice(0, index), tab, ...tabs.slice(index)];
}

function withPanels(
  state: WorkspaceState,
  activePanel: PanelIndex,
  changed: Partial<Record<PanelIndex, PanelState>>,
): WorkspaceState {
  return {
    ...state,
    activePanel,
    panels: [changed[0] ?? state.panels[0], changed[1] ?? state.panels[1]],
  };
}

/**
 * Moves the tab to its slot, keeping its whole state (history, trail, cursor, selection, view
 * options, lock). It becomes the active tab of the target panel, which becomes the active panel.
 * In the source panel the tab to the right takes over if the moved one was active (as closing
 * it does); a source panel left empty gets `emptyTab` on the roots overview (as a panel without
 * tabs gets after opening a tab set). Refused (state unchanged): an unknown tab, a full target
 * panel, or a panel left empty without `emptyTab` (or with an id in use).
 */
export function moveTab(state: WorkspaceState, action: MoveTab): WorkspaceState {
  const from = panelOf(state, action.tabId);
  if (from === undefined) return state;
  const source = state.panels[from];
  const fromIndex = source.tabs.findIndex((tab) => tab.id === action.tabId);
  const tab = source.tabs[fromIndex];
  if (tab === undefined) return state;
  const to = action.slot.panel;
  const rest = source.tabs.filter((candidate) => candidate !== tab);
  if (from === to) {
    const index = clampIndex(action.slot.index, source.tabs.length);
    const target = index > fromIndex ? index - 1 : index;
    if (target === fromIndex && source.activeTabId === tab.id && state.activePanel === to) return state;
    const tabs = insertAt(rest, target, tab);
    return withPanels(state, to, { [to]: { ...source, tabs, activeTabId: tab.id } });
  }
  const destination = state.panels[to];
  if (destination.tabs.length >= MAX_TABS_PER_PANEL) return state;
  let left: readonly TabState[] = rest;
  let activeTabId = source.activeTabId;
  const neighbour = rest[Math.min(fromIndex, rest.length - 1)];
  if (neighbour === undefined) {
    const empty = action.emptyTab;
    if (empty === undefined || panelOf(state, empty.id) !== undefined) return state;
    left = [createTab(empty.id, null, empty.defaults)];
    activeTabId = empty.id;
  } else if (activeTabId === tab.id) {
    activeTabId = neighbour.id;
  }
  const tabs = insertAt(destination.tabs, clampIndex(action.slot.index, destination.tabs.length), tab);
  return withPanels(state, to, {
    [from]: { ...source, tabs: left, activeTabId },
    [to]: { ...destination, tabs, activeTabId: tab.id },
  });
}

/**
 * Opens a copy of the tab at its slot: the folder, cursor and view options, a fresh history and
 * trail, unlocked (what `tab.copyToOther` always opened). It is shown in its panel; the active panel
 * stays, so the keyboard stays where it was. Refused: an unknown tab, an id in use, a full panel.
 */
export function copyTab(state: WorkspaceState, action: CopyTab): WorkspaceState {
  const original = findTab(state, action.tabId);
  const to = action.slot.panel;
  const panel = state.panels[to];
  if (original === undefined || panelOf(state, action.id) !== undefined) return state;
  if (panel.tabs.length >= MAX_TABS_PER_PANEL) return state;
  const { sort, viewMode, showHidden } = original;
  const copy = {
    ...createTab(action.id, original.location, { sort, viewMode, showHidden }),
    cursor: original.cursor,
  };
  const tabs = insertAt(panel.tabs, clampIndex(action.slot.index, panel.tabs.length), copy);
  return withPanels(state, state.activePanel, { [to]: { ...panel, tabs, activeTabId: copy.id } });
}

/** What dropping a dragged tab at a slot does: move or copy it there, nothing, or refused. */
export type TabDropOutcome =
  | { readonly kind: "move" | "copy"; readonly slot: TabSlot }
  /** The tab would stay where it is. */
  | { readonly kind: "none" }
  /** The target panel holds `MAX_TABS_PER_PANEL` tabs already. */
  | { readonly kind: "full"; readonly panel: PanelIndex };

export function tabDropOutcome(
  state: WorkspaceState,
  tabId: string,
  slot: TabSlot,
  copy: boolean,
): TabDropOutcome {
  const from = panelOf(state, tabId);
  if (from === undefined) return { kind: "none" };
  const target = state.panels[slot.panel];
  const grows = copy || from !== slot.panel;
  if (grows && target.tabs.length >= MAX_TABS_PER_PANEL) return { kind: "full", panel: slot.panel };
  if (!copy && from === slot.panel) {
    const index = target.tabs.findIndex((tab) => tab.id === tabId);
    if (slot.index === index || slot.index === index + 1) return { kind: "none" };
  }
  return { kind: copy ? "copy" : "move", slot };
}

/** Where a strip draws the insertion marker for a slot: before or after one of its tabs. */
export interface TabInsertion {
  readonly tabId: string;
  readonly side: "before" | "after";
}

/** The marker of a slot: before the tab at its index, or after the panel's last tab at its end. */
export function insertionMarker(state: WorkspaceState, slot: TabSlot): TabInsertion | null {
  const tabs = state.panels[slot.panel].tabs;
  const at = tabs[slot.index];
  if (at !== undefined) return { tabId: at.id, side: "before" };
  const last = tabs.at(-1);
  return last === undefined ? null : { tabId: last.id, side: "after" };
}

/** A tab of a strip as drawn now: its id and the horizontal centre of its box. */
export interface StripTabBox {
  readonly tabId: string;
  readonly centre: number;
}

/**
 * The slot under a pointer at `x` over a strip whose tabs are `boxes`, in strip order: the gap
 * between the tabs whose centres lie left and right of it. Where the two tabs belong to different
 * panels (the single layout's one strip), the separator's centre (`separator`) decides which
 * panel's end or start it is. `null` for a strip without tabs.
 */
export function tabSlotAt(
  state: WorkspaceState,
  boxes: readonly StripTabBox[],
  separator: number | null,
  x: number,
): TabSlot | null {
  const gap = boxes.filter((box) => box.centre < x).length;
  const before = boxes[gap - 1];
  const after = boxes[gap];
  const place = (tabId: string, offset: number): TabSlot | null => {
    const panel = panelOf(state, tabId);
    if (panel === undefined) return null;
    const index = state.panels[panel].tabs.findIndex((tab) => tab.id === tabId);
    return { panel, index: index + offset };
  };
  if (before === undefined) return after === undefined ? null : place(after.tabId, 0);
  if (after === undefined) return place(before.tabId, 1);
  const end = place(before.tabId, 1);
  const start = place(after.tabId, 0);
  if (end === null || start === null || end.panel === start.panel) return start;
  return separator !== null && x < separator ? end : start;
}
