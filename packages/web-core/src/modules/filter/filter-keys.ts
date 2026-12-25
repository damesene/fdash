/**
 * What the keys of the filter input do to the list (owner decision 2026-12-24): the query is typed
 * in the input, but the cursor stays in the list, so Enter, Up and Down act on it as they do there.
 */
import { cursorLeads, type InputMode } from "../../layout/layout-policy.ts";
import { isParentRow, type Row } from "../../listing/listing-view.ts";
import { PARENT_ROW_NAME } from "../../listing/parent-row-name.ts";
import type { FolderData } from "../../tab-kinds/folder/index.ts";

/**
 * Enter in the input: `open` the row under the cursor, only go to the `list` (the on-screen keyboard
 * of coarse input closes; the cursor is hardly seen there), or `nothing`: no row, or the parent row
 * while a query is typed (nothing matches), which would leave the folder.
 */
export function filterEnter(
  input: InputMode,
  row: Row | undefined,
  query: string,
): "open" | "list" | "nothing" {
  if (!cursorLeads(input)) return "list";
  return row === undefined || (isParentRow(row) && isTyped(query)) ? "nothing" : "open";
}

/** Whether a new query takes the cursor off the parent row, to the first entry it finds. */
export function queryLeavesParentRow(folder: FolderData, query: string): boolean {
  return folder.cursor === PARENT_ROW_NAME && isTyped(query);
}

const isTyped = (query: string) => query.trim() !== "";
