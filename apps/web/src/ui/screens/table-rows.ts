import type { ScreenCell, ScreenElementOf, ScreenPicture, ScreenRow } from "@fdash-app/contracts";
import type { PictureSource, RecordCell, RecordColumn, RecordParts, RecordRow } from "@fdash-app/ui-kit";
import { cellKey, type Draft, type DraftProblem, isFitColumn, type TableRoom } from "@fdash-app/web-core";

type Table = ScreenElementOf<"table">;

export const recordColumns = ({ columns }: Table, { least, away }: TableRoom): readonly RecordColumn[] =>
  columns.map(({ key, title, kind, sortable, width }) => ({
    id: key,
    title,
    ...(kind === "number" ? { numeric: true } : {}),
    ...(kind === "path" ? { path: true } : {}),
    ...(sortable === true ? { sortable } : {}),
    width: isFitColumn({ kind, width }) ? "fit" : (width ?? "usual"),
    least: least.get(key) ?? 0,
    away: away.get(key),
  }));

/** What the rows that are known need beside their cells. */
export function recordParts(table: Table, rows: Iterable<ScreenRow>): RecordParts {
  const known = [...rows];
  const hasMenu = table.menu !== undefined && table.menu.length > 0;
  return {
    ticks: known.some(({ selected }) => selected !== undefined),
    actions: hasMenu || known.some(({ actions = [] }) => actions.length > 0),
    pictures:
      table.pictures ??
      (known.some(({ picture }) => picture !== undefined) ? ("square" as const) : undefined),
  };
}

const cellOf = (row: ScreenRow, at: number): ScreenCell => {
  const cell = row.cells[at] ?? "";
  return typeof cell === "string" ? { text: cell } : cell;
};

export interface RowDrawing {
  readonly table: Table;
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly picture: (picture: ScreenPicture) => PictureSource;
  readonly problemText: (problem: DraftProblem) => string;
}

/** What is wrong in the cells of a row, the cell of `column` first. */
export function problemsOf(
  row: ScreenRow,
  { table, drafts }: Pick<RowDrawing, "table" | "drafts">,
  column: string | undefined,
): readonly { readonly title: string; readonly problem: string | DraftProblem }[] {
  const wrong = table.columns.flatMap(({ key, title }, at) => {
    const draft = drafts.get(cellKey({ table: table.id, row: row.key, column: key }));
    const problem = draft?.problem ?? cellOf(row, at).error;
    return problem === undefined ? [] : [{ key, title, problem }];
  });
  return wrong.sort((a, b) => Number(b.key === column) - Number(a.key === column));
}

/** A row as the table draws it, with what the user typed into its cells. */
export function recordRow(row: ScreenRow, drawing: RowDrawing): RecordRow {
  const { table, drafts, picture, problemText } = drawing;
  const { actions = [], selected, level, collapsed } = row;
  const problem = actions.find(({ error }) => error !== undefined)?.error;
  const cells = table.columns.map(({ key }, at): RecordCell => {
    const { text, info, tone, was, error } = cellOf(row, at);
    const draft = drafts.get(cellKey({ table: table.id, row: row.key, column: key }));
    const wrong = draft?.problem === undefined ? error : problemText(draft.problem);
    return {
      text: draft === undefined ? text : String(draft.value),
      ...(info === undefined ? {} : { info }),
      ...(tone === undefined ? {} : { tone }),
      ...(was === undefined ? {} : { was }),
      ...(wrong === undefined ? {} : { error: wrong }),
    };
  });
  return {
    id: row.key,
    cells,
    heading: row.heading === true,
    hasActions: actions.length > 0 || (table.menu !== undefined && selected !== undefined),
    ...(row.picture === undefined ? {} : { picture: picture(row.picture) }),
    ...(selected === undefined ? {} : { ticked: selected }),
    ...(level === undefined ? {} : { level }),
    ...(collapsed === undefined ? {} : { collapsed }),
    ...(problem === undefined ? {} : { problem }),
  };
}
