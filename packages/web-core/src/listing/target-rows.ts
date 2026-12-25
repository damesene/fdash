/**
 * The rows an action on a tab acts on (brief 11.3): the marked rows in view order, else the row
 * under the cursor. File commands, the clipboard, Properties and a drag of the selection all take
 * their rows from here, so the rule lives in one place.
 */
import type { FolderData } from "../tab-kinds/folder/index.ts";
import { cursorRow, isParentRow, nameKey, type Row } from "./listing-view.ts";
import type { MenuScope } from "./pointer-policy.ts";

/** The rows of `rows` whose names are in `tab`'s selection, in view order. */
export function markedRows(folder: Pick<FolderData, "selection">, rows: readonly Row[]): readonly Row[] {
  if (folder.selection.length === 0) return [];
  const marked = new Set(folder.selection.map(nameKey));
  return rows.filter((row) => marked.has(nameKey(row.name)));
}

/**
 * The marked rows, else the cursor's row (none when the list is empty or the cursor is on the
 * parent row; the parent row is never marked). With the scope `cursor`
 * (a context menu opened on an unmarked row while others are marked) only the cursor's row.
 */
export function targetRows(
  folder: Pick<FolderData, "selection" | "cursor">,
  rows: readonly Row[],
  scope: MenuScope = "selection",
): readonly Row[] {
  const marked = scope === "cursor" ? [] : markedRows(folder, rows);
  if (marked.length > 0) return marked;
  // The parent row (`..`) leads to another folder: it is never what an action acts on.
  const row = cursorRow(rows, folder.cursor);
  return row === undefined || isParentRow(row) ? [] : [row];
}
