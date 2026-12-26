import type { ScreenColumn } from "@fdash-app/contracts";
import { isNarrowTable } from "./room.ts";

/** Where a column goes that has no room of its own: to the second line of the first column, or away. */
export type ColumnAway = "below" | "hide";

/** How a table stands in its width; every user interface draws it by this, so no column ever vanishes by accident. */
export interface TableRoom {
  /** Little width: the details are for editing, a tap opens them. */
  readonly isNarrow: boolean;
  /** The least width of each column that stays, in rem. */
  readonly least: ReadonlyMap<string, number>;
  readonly away: ReadonlyMap<string, ColumnAway>;
}

/** The least width by the kind of a column, in rem: under it nobody can read what it shows. */
const LEAST = { wide: 10, usual: 5 } as const;
/** A letter and the room beside a text, in rem, a little more than any density takes. */
const LETTER = 0.55;
const BESIDE_TEXT = 0.75;
/** A column as wide as what it shows keeps its title, so far, and a number its digits. */
const TITLE_LETTERS = { least: 3, most: 16 } as const;
const DIGITS = 6;
/** The scroll bar and the padding of a row, a tick box, the menu button, a picture; in rem. */
const AROUND = { row: 1.75, ticks: 2.75, actions: 3.25, pictures: 4 } as const;

type Column = Pick<ScreenColumn, "key" | "title" | "kind" | "width" | "narrow">;

export const isFitColumn = ({ kind, width }: Pick<Column, "kind" | "width">): boolean =>
  width === "fit" || (width === undefined && kind === "number");

function leastOf(column: Column): number {
  if (!isFitColumn(column)) return column.width === "wide" ? LEAST.wide : LEAST.usual;
  const { least, most } = TITLE_LETTERS;
  const letters = Math.max(least, Math.min(most, column.title.length), column.kind === "number" ? DIGITS : 0);
  return letters * LETTER + BESIDE_TEXT;
}

/**
 * Which columns have a place of their own. In a narrow table those marked `narrow` have none. In any other they go only when the
 * least widths do not fit: first those marked `hide`, then those marked `below`, then the others, which stand below too; of each the
 * last one first. The first column always stays.
 */
export function tableRoom(
  columns: readonly Column[],
  widthInRem: number | undefined,
  has: { readonly ticks: boolean; readonly actions: boolean; readonly pictures: boolean },
): TableRoom {
  const isNarrow = widthInRem !== undefined && isNarrowTable(widthInRem);
  const least = new Map(columns.map((column) => [column.key, leastOf(column)]));
  const away = new Map<string, ColumnAway>();
  const [, ...others] = columns;
  const send = ({ key, narrow }: Column) => {
    away.set(key, narrow ?? "below");
    least.delete(key);
  };
  if (isNarrow) for (const column of others) if (column.narrow !== undefined) send(column);
  const around =
    AROUND.row +
    (has.ticks ? AROUND.ticks : 0) +
    (has.actions ? AROUND.actions : 0) +
    (has.pictures ? AROUND.pictures : 0);
  const isTooWide = () =>
    widthInRem !== undefined && around + [...least.values()].reduce((sum, one) => sum + one, 0) > widthInRem;
  for (const kind of ["hide", "below", undefined] as const)
    for (const column of others.toReversed())
      if (column.narrow === kind && least.has(column.key) && isTooWide()) send(column);
  return { isNarrow, least, away };
}
