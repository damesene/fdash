/**
 * What the Info sheet shows about the selection (or, with nothing selected, the item under the
 * cursor): one item's name, path, size, date and type, or for several items how many files and
 * folders they are and how large the files are together. Folder sizes are not computed (a folder
 * counts as an item and adds no bytes).
 */
import type { VfsPathDto } from "@fdash/contracts";
import type { TabState } from "../workspace/workspace-state.ts";
import { type EntryIcon, entryIcon } from "./file-type.ts";
import { cursorRow, isParentRow, nameKey, type Row } from "./listing-view.ts";

export interface ItemInfo {
  readonly name: string;
  readonly path: VfsPathDto;
  readonly kind: Row["kind"];
  readonly type: EntryIcon;
  /** Bytes of a file; absent for folders and when unknown. */
  readonly size?: number;
  readonly mtimeMs: number;
  /** Direct children of a folder, when the listing counted them. */
  readonly childCount?: number;
}

export type SelectionInfo =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly item: ItemInfo }
  | {
      readonly kind: "many";
      readonly count: number;
      readonly files: number;
      readonly folders: number;
      /** Bytes of the selected files together. */
      readonly bytes: number;
      /** The folder the items are in. */
      readonly folder: VfsPathDto | null;
    };

function itemInfo(row: Row): ItemInfo {
  return {
    name: row.displayName,
    path: row.path,
    kind: row.kind,
    type: entryIcon(row),
    ...(row.kind === "file" && row.size !== undefined ? { size: row.size } : {}),
    mtimeMs: row.mtimeMs,
    ...(row.childCount === undefined ? {} : { childCount: row.childCount }),
  };
}

/**
 * The Info sheet's content for a tab's rows (in view order): the selection, else the cursor row;
 * the cursor row alone with the scope `cursor` (a context menu opened on an unmarked row).
 */
export function selectionInfo(
  tab: TabState,
  rows: readonly Row[],
  scope: "selection" | "cursor" = "selection",
): SelectionInfo {
  const selected = new Set(scope === "cursor" ? [] : tab.selection.map(nameKey));
  const items = (
    selected.size === 0
      ? [cursorRow(rows, tab.cursor)].flatMap((row) => (row === undefined ? [] : [row]))
      : rows.filter((row) => selected.has(nameKey(row.name)))
  ).filter((row) => !isParentRow(row));
  const [first] = items;
  if (first === undefined) return { kind: "none" };
  if (items.length === 1) return { kind: "one", item: itemInfo(first) };
  const folders = items.filter((row) => row.kind === "directory" || row.kind === "root").length;
  return {
    kind: "many",
    count: items.length,
    files: items.filter((row) => row.kind === "file").length,
    folders,
    bytes: items.reduce((sum, row) => sum + (row.kind === "file" ? (row.size ?? 0) : 0), 0),
    folder: tab.location,
  };
}
