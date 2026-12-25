/**
 * Touch selection (brief 11.7 item 5), as pure functions like `clickRow` for the mouse. Selection
 * mode is not stored separately: a tab is in selection mode while its selection is not empty. So
 * it ends when the last item is toggled off or the selection is cleared (the Done
 * button runs `selection.clear`, and so does the system back gesture in the single layout, see
 * {@link backEndsSelection}), and a selection kept across a resize or a layout switch keeps the
 * mode too. The cursor marks the last item touched and anchors ranges.
 */

import type { Layout } from "../layout/layout-policy.ts";
import type { FolderData } from "../tab-kinds/folder/index.ts";
import { sameName, type WorkspaceAction } from "../workspace/workspace-state.ts";
import { isParentRow, type Row, rangeNames } from "./listing-view.ts";

/** Whether a tab is in selection mode, by its folder data (none: a tab that lists nothing). */
export function inSelectionMode(folder: FolderData | undefined): boolean {
  return folder !== undefined && folder.selection.length > 0;
}

/**
 * Whether the system back gesture ends selection mode now instead of leaving the app: in the
 * single layout while the shown tab is in selection mode. The app adds a back entry for as long as
 * this holds (`Platform.pushBackEntry`) and runs `selection.clear` when it is used.
 */
export function backEndsSelection(layout: Layout, folder: FolderData | undefined): boolean {
  return layout === "single" && inSelectionMode(folder);
}

/**
 * What a touch on a row does:
 * - `open`: a tap on the row outside its icon opens it (the app runs `entry.open`), also while
 *   items are selected; opening a folder shows another folder, whose selection starts empty;
 * - `select`: changes the selection (the actions say how);
 * - `drag`: a long-press on an item already selected starts dragging the selection (item 8);
 * - `none`: nothing (no such row).
 */
export interface TouchOutcome {
  readonly intent: "open" | "select" | "drag" | "none";
  readonly actions: readonly WorkspaceAction[];
}

const NOTHING: TouchOutcome = { intent: "none", actions: [] };

/**
 * A tap on row `index` outside its icon: opens it, in selection mode too (owner decision
 * 2026-12-20, brief 11.7 item 5, after MiXplorer). The selection is left as it is.
 */
export function tapRow(_folder: FolderData, rows: readonly Row[], index: number): TouchOutcome {
  const row = rows[index];
  if (row === undefined) return NOTHING;
  return { intent: "open", actions: [{ type: "setCursor", name: row.name }] };
}

/**
 * A tap on the type icon of row `index`: toggles that item's selection, always; with nothing
 * selected it starts selection mode. The roots overview and the parent row have no selection:
 * there it opens.
 */
export function tapRowIcon(folder: FolderData, rows: readonly Row[], index: number): TouchOutcome {
  const row = rows[index];
  if (row === undefined) return NOTHING;
  if (folder.location === null || isParentRow(row)) return tapRow(folder, rows, index);
  return {
    intent: "select",
    actions: [
      { type: "select", names: [row.name], mode: "toggle" },
      { type: "setCursor", name: row.name },
    ],
  };
}

/**
 * A long-press on row `index`. Outside selection mode it enters selection mode with that row
 * selected; in selection mode, on an unselected row it adds the whole range from the last item
 * touched, and on a selected row it starts a drag. The roots overview and the parent row have no
 * selection: nothing happens there.
 */
export function longPressRow(folder: FolderData, rows: readonly Row[], index: number): TouchOutcome {
  const row = rows[index];
  if (row === undefined || folder.location === null || isParentRow(row)) return NOTHING;
  const cursor: WorkspaceAction = { type: "setCursor", name: row.name };
  if (!inSelectionMode(folder)) {
    return { intent: "select", actions: [{ type: "select", names: [row.name], mode: "replace" }, cursor] };
  }
  if (folder.selection.some((name) => sameName(name, row.name))) return { intent: "drag", actions: [] };
  // From the last item touched (the cursor); without one, just this row.
  const names = rangeNames(rows, folder.cursor, row.name);
  return { intent: "select", actions: [{ type: "select", names, mode: "add" }, cursor] };
}
