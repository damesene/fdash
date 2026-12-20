/**
 * Touch selection (brief 11.7 item 5), as pure functions like `clickRow` for the mouse. Selection
 * mode is not stored separately: a tab is in selection mode while its selection is not empty. So
 * it ends when the last item is toggled off or the selection is cleared (Escape runs
 * `selection.clear`, and so does the system back gesture in the single layout, see
 * {@link backEndsSelection}), and a selection kept across a resize or a layout switch keeps the
 * mode too. The cursor marks the last item touched and anchors ranges.
 */

import type { Layout } from "../layout/layout-policy.ts";
import { sameName, type TabState, type WorkspaceAction } from "../workspace/workspace-state.ts";
import { type Row, rangeNames } from "./listing-view.ts";

/** Whether a tab is in selection mode. */
export function inSelectionMode(tab: TabState): boolean {
  return tab.selection.length > 0;
}

/**
 * Whether the system back gesture ends selection mode now instead of leaving the app: in the
 * single layout while the shown tab is in selection mode. The app adds a back entry for as long as
 * this holds (`Platform.pushBackEntry`) and runs `selection.clear` when it is used.
 */
export function backEndsSelection(layout: Layout, tab: TabState): boolean {
  return layout === "single" && inSelectionMode(tab);
}

/**
 * What a touch on a row does:
 * - `open`: a tap outside selection mode opens the row (the app runs `entry.open`);
 * - `select`: changes the selection (the actions say how);
 * - `drag`: a long-press on an item already selected starts dragging the selection (item 8);
 * - `none`: nothing (no such row).
 */
export interface TouchOutcome {
  readonly intent: "open" | "select" | "drag" | "none";
  readonly actions: readonly WorkspaceAction[];
}

const NOTHING: TouchOutcome = { intent: "none", actions: [] };

/** A tap on row `index`: toggles it in selection mode, else opens it. */
export function tapRow(tab: TabState, rows: readonly Row[], index: number): TouchOutcome {
  const row = rows[index];
  if (row === undefined) return NOTHING;
  const cursor: WorkspaceAction = { type: "setCursor", name: row.name };
  if (!inSelectionMode(tab)) return { intent: "open", actions: [cursor] };
  return { intent: "select", actions: [{ type: "select", names: [row.name], mode: "toggle" }, cursor] };
}

/**
 * A long-press on row `index`. Outside selection mode it enters selection mode with that row
 * selected; in selection mode, on an unselected row it adds the whole range from the last item
 * touched, and on a selected row it starts a drag. The roots overview has no selection.
 */
export function longPressRow(tab: TabState, rows: readonly Row[], index: number): TouchOutcome {
  const row = rows[index];
  if (row === undefined || tab.location === null) return NOTHING;
  const cursor: WorkspaceAction = { type: "setCursor", name: row.name };
  if (!inSelectionMode(tab)) {
    return { intent: "select", actions: [{ type: "select", names: [row.name], mode: "replace" }, cursor] };
  }
  if (tab.selection.some((name) => sameName(name, row.name))) return { intent: "drag", actions: [] };
  // From the last item touched (the cursor); without one, just this row.
  const names = rangeNames(rows, tab.cursor, row.name);
  return { intent: "select", actions: [{ type: "select", names, mode: "add" }, cursor] };
}
