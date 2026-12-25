/**
 * A narrowed view (owner decision 2026-12-21, type to filter): a module such as the filter
 * (`modules/filter`) may narrow what a tab shows to the rows it keeps. The core knows only this
 * shape: the rows kept, and the listing option `filter` (`GET /fs/list?filter=`) that gives the same
 * rows when the client does not hold the complete listing. The parent row always stays.
 *
 * Marks follow what is shown (owner's rule): a marked row the narrowing hides is unmarked and stays
 * unmarked when the narrowing ends; marked rows still shown stay marked. The cursor stays on its
 * row while it is shown, else it goes to the first shown row.
 */
import type { FolderData } from "../tab-kinds/folder/index.ts";
import type { EntryNameDto } from "../workspace/workspace-state.ts";
import { cursorIndex, indexOfName, isParentRow, nameKey, type Row } from "./listing-view.ts";

export interface ListingNarrowing {
  /** Whether a row stays in view (never asked for the parent row, which always stays). */
  readonly keeps: (row: Row) => boolean;
  /** The listing's `filter` option that keeps the same rows on the server. */
  readonly serverFilter: string;
}

/** The rows of a view a narrowing keeps, the parent row first as before. */
export function narrowView(view: readonly Row[], narrowing: ListingNarrowing): readonly Row[] {
  return view.filter((row) => isParentRow(row) || narrowing.keeps(row));
}

/** What a tab changes when its view is narrowed to `shown`. */
export interface NarrowingChange {
  /** Marked names no longer shown: they are unmarked. */
  readonly unmark: readonly EntryNameDto[];
  /** Where the cursor goes, or `undefined` when it stays (its row is shown, or nothing is). */
  readonly cursor: EntryNameDto | undefined;
}

/** The marks and the cursor of `tab` after its view was narrowed to `shown` (a complete view). */
export function narrowingChange(folder: FolderData, shown: readonly Row[]): NarrowingChange {
  const kept = new Set(shown.map((row) => nameKey(row.name)));
  const unmark = folder.selection.filter((name) => !kept.has(nameKey(name)));
  const stays = folder.cursor === null || indexOfName(shown, folder.cursor) !== -1;
  return { unmark, cursor: stays ? undefined : shown[cursorIndex(shown, null)]?.name };
}
