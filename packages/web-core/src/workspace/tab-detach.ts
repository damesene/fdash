/**
 * Tabs shown in a window of their own (ADR-0038): the workspace reducer's part. The app's window keeps
 * them in `WorkspaceState.detached`, each with the place it had, so none is lost or doubled whichever
 * window goes first. Their place in the panel stays reserved (`canOpenTab`).
 */
import { mergedKind } from "../tab-kinds/tab-questions.ts";
import { insertTab, withPanels } from "./tab-move.ts";
import {
  type DetachedTabState,
  hasRoom,
  type PanelIndex,
  panelOf,
  type WorkspaceAction,
  type WorkspaceState,
} from "./workspace-state.ts";

type Action<Type extends WorkspaceAction["type"]> = Extract<WorkspaceAction, { readonly type: Type }>;

/** Keeps what the tab's window reports: another file, another place in it. */
export function updateDetached(state: WorkspaceState, action: Action<"setDetachedKind">): WorkspaceState {
  const entry = findDetached(state, action.windowId);
  if (entry === undefined) return state;
  const kind = mergedKind(entry.tab, action.kind);
  if (kind === null) return state;
  const changed: DetachedTabState = { ...entry, tab: { ...entry.tab, ...kind } };
  return { ...state, detached: state.detached.map((each) => (each === entry ? changed : each)) };
}

/** Puts the tab back at its place, shown. Unchanged when its panel is full (a tab set was undone). */
export function attachTab(state: WorkspaceState, action: Action<"attachTab">): WorkspaceState {
  const entry = findDetached(state, action.windowId);
  if (entry === undefined || !hasRoom(state, entry.slot.panel)) return state;
  return putBack(state, entry, entry.slot.panel, "shown");
}

/**
 * The window was closed, and its tab with it. A locked tab is not closed by that: it goes back behind the
 * others, into the other panel when its own is full, and stays detached when both are.
 */
export function closeDetached(state: WorkspaceState, action: Action<"closeDetached">): WorkspaceState {
  const entry = findDetached(state, action.windowId);
  if (entry === undefined) return state;
  if (!entry.tab.locked) return { ...state, detached: without(state, entry) };
  const panel = roomFor(state, entry.slot.panel);
  return panel === undefined ? state : putBack(state, entry, panel, "behind");
}

/**
 * Every detached tab as a tab of its panel again: the app starts, and the windows it had are gone. One that finds both
 * panels full (a tab set was undone) stays detached, so it is stored and comes back at a later start.
 */
export function attachAll(state: WorkspaceState): WorkspaceState {
  return state.detached.reduce((current, entry) => {
    const panel = roomFor(current, entry.slot.panel);
    return panel === undefined ? current : putBack(current, entry, panel, "behind");
  }, state);
}

export function findDetached(state: WorkspaceState, windowId: string): DetachedTabState | undefined {
  return state.detached.find((entry) => entry.windowId === windowId);
}

const without = (state: WorkspaceState, entry: DetachedTabState) =>
  state.detached.filter((each) => each !== entry);

function roomFor(state: WorkspaceState, preferred: PanelIndex): PanelIndex | undefined {
  if (hasRoom(state, preferred)) return preferred;
  const other = preferred === 0 ? 1 : 0;
  return hasRoom(state, other) ? other : undefined;
}

function putBack(
  state: WorkspaceState,
  entry: DetachedTabState,
  to: PanelIndex,
  how: "shown" | "behind",
): WorkspaceState {
  const rest = { ...state, detached: without(state, entry) };
  // It is a tab already: only a bug can lead here, and a second one with its id would be worse.
  if (panelOf(state, entry.tab.id) !== undefined) return rest;
  const panel = state.panels[to];
  const tabs = insertTab(panel.tabs, entry.slot.index, entry.tab);
  const activeTabId = how === "shown" ? entry.tab.id : panel.activeTabId;
  return withPanels(rest, how === "shown" ? to : state.activePanel, {
    [to]: { ...panel, tabs, activeTabId },
  });
}
