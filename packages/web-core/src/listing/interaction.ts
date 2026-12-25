/**
 * Pointer behaviour of a file list, as pure functions (brief 11.1: decided in web-core,
 * tested without React). The app turns their results into workspace actions.
 */

import type { FolderData } from "../tab-kinds/folder/index.ts";
import type { WorkspaceAction } from "../workspace/workspace-state.ts";
import { cursorRow, type Row, rangeNames } from "./listing-view.ts";

/**
 * A click on row `index`: the cursor goes there; a plain click selects that row only, Ctrl (or Cmd)
 * toggles it, Shift selects the range from the cursor (the first row when there is none yet). The
 * roots overview has no selection.
 */
export function clickRow(
  folder: FolderData,
  rows: readonly Row[],
  index: number,
  modifiers: { readonly toggle: boolean; readonly range: boolean },
): readonly WorkspaceAction[] {
  const row = rows[index];
  if (row === undefined) return [];
  const cursor: WorkspaceAction = { type: "setCursor", name: row.name };
  if (folder.location === null) return [cursor];
  if (modifiers.range) {
    const anchor = cursorRow(rows, folder.cursor)?.name ?? row.name;
    return [{ type: "select", names: rangeNames(rows, anchor, row.name), mode: "replace" }, cursor];
  }
  return [{ type: "select", names: [row.name], mode: modifiers.toggle ? "toggle" : "replace" }, cursor];
}
