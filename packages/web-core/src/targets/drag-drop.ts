/**
 * Drag to tab and to the other panel (brief 11.5, 11.7 item 8): what a drag carries and where a
 * drop goes. The app's drag layer only reports the pressed row and the drop target.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { ActionItem } from "../commands/file-commands.ts";
import { type EntryRow, isEntryRow, type Row } from "../listing/listing-view.ts";
import { markedRows } from "../listing/target-rows.ts";
import { inSelectionMode } from "../listing/touch-interaction.ts";
import type { FolderData } from "../tab-kinds/folder/index.ts";
import { type EntryNameDto, type PanelIndex, sameName } from "../workspace/workspace-state.ts";

/**
 * What is under the pointer during a drag: a tab (its folder), a panel's list outside its rows
 * (the folder it shows), the page of a plugin's own that takes files, or the row `name` of a panel's list (a folder row or the parent row: that
 * folder; another row: the panel's folder). `dropVerdict` decides what a drop there does.
 *
 * A row is named, not counted: a listing that refreshes during the hover moves rows, and the drop
 * still goes to the folder the pointer was on. `index` is where that row was then, for the frame
 * only; the verdict's highlight carries where it is now.
 */
export type DropTarget =
  | { readonly kind: "tab"; readonly tabId: string }
  | { readonly kind: "panel"; readonly panel: PanelIndex }
  | { readonly kind: "page"; readonly tabId: string }
  | {
      readonly kind: "row";
      readonly panel: PanelIndex;
      readonly name: EntryNameDto;
      readonly index: number;
    };

export interface DragPayload {
  /** The folder the items are dragged from. */
  readonly from: VfsPathDto;
  readonly items: readonly ActionItem[];
  /**
   * The pressed row when it is outside the selection: it alone is dragged and the cursor moves to
   * it; `null` when the selection is dragged.
   */
  readonly single: EntryNameDto | null;
}

function pressedRow(folder: FolderData, rows: readonly Row[], index: number | null): EntryRow | null {
  if (index === null || folder.location === null) return null;
  const row = rows[index];
  // Roots and the parent row are not dragged.
  return row === undefined || !isEntryRow(row) ? null : row;
}

const isSelected = (folder: FolderData, name: EntryNameDto) =>
  folder.selection.some((selected) => sameName(selected, name));

/**
 * Whether a drag may start from the row pressed (`null`: the press was not on a row). A mouse
 * drags any entry; a finger only drags an item already selected, in selection mode, so a
 * long-press elsewhere still selects.
 */
export function canStartDrag(
  folder: FolderData,
  rows: readonly Row[],
  index: number | null,
  pointer: "mouse" | "touch",
): boolean {
  const row = pressedRow(folder, rows, index);
  if (row === null) return false;
  return pointer === "mouse" || (inSelectionMode(folder) && isSelected(folder, row.name));
}

/** What a drag from row `index` carries: the selection when the row is in it, else the row. */
export function dragPayload(
  folder: FolderData,
  rows: readonly Row[],
  index: number | null,
): DragPayload | null {
  const row = pressedRow(folder, rows, index);
  const from = folder.location;
  if (row === null || from === null) return null;
  const inSelection = isSelected(folder, row.name);
  const chosen = inSelection ? markedRows(folder, rows).filter(isEntryRow) : [row];
  return {
    from,
    items: chosen.map((item) => ({ path: item.path, displayName: item.displayName, kind: item.kind })),
    single: inSelection ? null : row.name,
  };
}

/**
 * Whether the list under the pointer scrolls while a drag nears its top or bottom edge (owner
 * decision 2026-12-21): a finger's drag stays in the list it started in and reaches rows off
 * screen that way; the mouse keeps the desktop behaviour.
 */
export function scrollsAtEdges(pointer: "mouse" | "touch"): boolean {
  return pointer === "touch";
}
