import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import type { ScreenDescription } from "./description.ts";

/** What the user interface knows of a table besides its description. It stays while the tab is hidden. */
export interface TableView {
  /** The place of the cursor, and the row there when it is known; -1 without rows. */
  readonly cursor: { readonly at: number; readonly row: string | undefined };
  /** A cell with a second line or a picture was seen: the rows stay high from then on. */
  readonly isTall: boolean;
}

export const NEW_TABLE: TableView = { cursor: { at: 0, row: undefined }, isTall: false };

const isTallRow = (row: ScreenRow) =>
  row.heading !== true &&
  (row.picture !== undefined ||
    row.cells.some((cell) => typeof cell === "object" && cell.info !== undefined));

/** The view of a table after an update. `mayMove`: the plugin knows where the user went last, so it may move the cursor. */
export function tableAfter(
  view: TableView,
  table: ScreenElementOf<"table">,
  before: ScreenElementOf<"table"> | undefined,
  rows: ReadonlyMap<number, ScreenRow>,
  mayMove: boolean,
): TableView {
  const isTall = view.isTall || table.pictures !== undefined || [...rows.values()].some(isTallRow);
  const cursor = cursorAfter(view.cursor, table, before, rows, mayMove);
  const isSame = cursor.at === view.cursor.at && cursor.row === view.cursor.row && isTall === view.isTall;
  return isSame ? view : { ...view, cursor, isTall };
}

function cursorAfter(
  cursor: TableView["cursor"],
  table: ScreenElementOf<"table">,
  before: ScreenElementOf<"table"> | undefined,
  rows: ReadonlyMap<number, ScreenRow>,
  mayMove: boolean,
): TableView["cursor"] {
  const wanted = table.cursor;
  if (mayMove && wanted !== undefined && (wanted.row !== before?.cursor?.row || wanted.row === cursor.row))
    return { at: wanted.at, row: wanted.row };
  // The row under the cursor may stand elsewhere now, after a sort or because others came before it.
  const isThere = cursor.row !== undefined && rows.get(cursor.at)?.key === cursor.row;
  const moved = isThere ? undefined : [...rows].find(([, { key }]) => key === cursor.row)?.[0];
  const at = Math.min(moved ?? cursor.at, table.rowCount - 1);
  const known = Math.max(at, table.rowCount === 0 ? -1 : 0);
  return { at: known, row: rows.get(known)?.key ?? (known === cursor.at ? cursor.row : undefined) };
}

export const cellText = (row: ScreenRow, column: number): string => {
  const cell = row.cells[column] ?? "";
  return typeof cell === "string" ? cell : cell.text;
};

/** A row that is known, by its key. */
export function knownRow(screen: ScreenDescription, table: string, key: string): ScreenRow | undefined {
  for (const row of screen.rows.get(table)?.values() ?? []) if (row.key === key) return row;
  return undefined;
}
