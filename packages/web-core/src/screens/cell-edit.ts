import { SCREEN_LIMITS, type ScreenElementOf, type ScreenRow } from "@fdash-app/contracts";
import { cellKey, type Draft, type DraftProblem, type ScreenCellPlace, textProblem } from "./drafts.ts";
import { cellText } from "./table-view.ts";

type Table = ScreenElementOf<"table">;

/** A cell that is edited now: the plugin hears of the text when the edit ends, and of nothing when it is given up. */
export interface CellEdit {
  readonly row: string;
  readonly column: number;
  /** The title of the column. */
  readonly title: string;
  readonly before: string;
  readonly value: string;
  /** The whole text is chosen when the edit begins, so the next letter takes its place. */
  readonly selectsAll: boolean;
  /** Where the row stood last. */
  readonly index: number;
}

/** What a user interface draws over the cell. */
export interface CellEditor extends CellEdit {
  readonly problem: DraftProblem | undefined;
}

/** `typed` takes the place of the text of the cell. */
export function cellEdit(
  table: Table,
  drafts: ReadonlyMap<string, Draft>,
  row: ScreenRow,
  {
    index,
    column,
    typed,
  }: { readonly index: number; readonly column: number; readonly typed?: string | undefined },
): CellEdit | undefined {
  const title = table.columns[column]?.title;
  if (title === undefined) return undefined;
  const before = textInCell(table, drafts, row, column);
  return {
    row: row.key,
    column,
    title,
    before,
    value: typed ?? before,
    selectsAll: typed === undefined,
    index,
  };
}

/** What a cell shows: what the user typed until the plugin has answered it, else the plugin's text. */
export function textInCell(
  { id, columns }: Table,
  drafts: ReadonlyMap<string, Draft>,
  row: ScreenRow,
  column: number,
): string {
  const draft = drafts.get(cellKey({ table: id, row: row.key, column: columns[column]?.key ?? "" }));
  return draft === undefined ? cellText(row, column) : String(draft.value);
}

/**
 * Where the row of an edit stands now, as others may have come before it. A row nobody knows is out of the rows that were asked
 * for, or `gone` when another one stands in its place.
 */
export function placeOfEdit(
  { row, index }: CellEdit,
  rows: ReadonlyMap<number, ScreenRow>,
  rowCount: number,
): number | "gone" {
  const there = rows.get(index);
  if (there?.key === row) return index;
  const isOutOfView = there === undefined && index < rowCount;
  return placeOfRow(rows, row) ?? (isOutOfView ? index : "gone");
}

function placeOfRow(rows: ReadonlyMap<number, ScreenRow>, key: string): number | undefined {
  for (const [at, row] of rows) if (row.key === key) return at;
  return undefined;
}

export const editProblem = ({ columns }: Table, { column, value }: CellEdit): DraftProblem | undefined => {
  const described = columns[column];
  return described === undefined ? undefined : textProblem(described, value, SCREEN_LIMITS.label);
};

/** The cell of an edit, when its text is another one than before. */
export function changedCell({ id, columns }: Table, edit: CellEdit): ScreenCellPlace | undefined {
  const key = columns[edit.column]?.key;
  if (key === undefined || edit.value === edit.before) return undefined;
  return { table: id, row: edit.row, column: key };
}
