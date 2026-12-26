import type { ScreenSort } from "@fdash-app/contracts";
import { keyOf } from "./part.ts";
import type { SortedRows } from "./sorted-rows.ts";
import type { Cell, Column, RowGroup, Rows, TableOptions } from "./table-options.ts";

/** What stands below each other in a table: a row of the author, or the heading of a group. */
export type Line<Row> =
  | { readonly key: string; readonly row: Row; readonly group?: undefined }
  | { readonly key: string; readonly group: RowGroup<Row>; readonly row?: undefined };

/** The lines the user sees: groups in their order, the rows of each sorted among themselves, folded ones left out. */
export function linesOf<Row>(
  rows: Rows<Row>,
  sort: ScreenSort | undefined,
  options: TableOptions<Row>,
  sorter: SortedRows,
): readonly Line<Row>[] {
  const line = (row: Row): Line<Row> => ({ key: keyOf(options.rowKey(row)), row });
  if (!("groups" in rows)) return sorted("", rows, sort, options, sorter).map(line);
  sorter.keepOnly(new Set(rows.groups.map(({ key }) => partOf(key))));
  return rows.groups.flatMap((group) => [
    { key: `group:${group.key}`, group },
    ...(group.collapsed === true
      ? []
      : sorted(partOf(group.key), group.rows, sort, options, sorter).map(line)),
  ]);
}

/** All rows, also those of folded groups. */
export const allRows = <Row>(rows: Rows<Row>): readonly Row[] =>
  "groups" in rows ? rows.groups.flatMap((group) => group.rows) : rows;

/** Whether a group is selected: `some` when only some of its rows are, `undefined` when none can be. */
export function groupSelected<Row>(
  { rows }: RowGroup<Row>,
  { selected }: TableOptions<Row>,
): boolean | "some" | undefined {
  if (selected === undefined) return undefined;
  let [all, any, able] = [true, false, false];
  for (const row of rows) {
    const is = selected(row);
    if (is === undefined) continue;
    able = true;
    all &&= is === true;
    any ||= is !== false;
  }
  if (!able) return undefined;
  return all || (any && "some");
}

const partOf = (group: string | number) => `group:${group}`;

function sorted<Row>(
  part: string,
  rows: readonly Row[],
  sort: ScreenSort | undefined,
  options: TableOptions<Row>,
  sorter: SortedRows,
): readonly Row[] {
  const column = options.columns.find((one) => columnKey(one) === sort?.column);
  if (sort === undefined || column?.sort === undefined) return rows;
  const { value, sort: by } = column;
  const sortedBy = by === true ? (row: Row) => shownIn(value(row)) : by;
  return sorter.sort(part, rows, sort, sortedBy, options.level);
}

export const columnKey = <Row>({ key, title }: Pick<Column<Row>, "key" | "title">) => key ?? title;

export const shownIn = (cell: Cell): string | number =>
  typeof cell === "number" || typeof cell === "string" ? cell : cell ? cell.text : "";
