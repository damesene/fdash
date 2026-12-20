/**
 * The name of a folder listing's parent row (`..`, owner decision 2026-12-20, brief 11.6). No entry
 * can have it (the domain rejects `.` and `..` as names), so it identifies the row for the cursor
 * without colliding with an entry. The workspace never puts it in a selection.
 */
import type { EntryNameDto } from "../workspace/workspace-state.ts";

export const PARENT_ROW_NAME = "..";

export function isParentName(name: EntryNameDto): boolean {
  return name === PARENT_ROW_NAME;
}
