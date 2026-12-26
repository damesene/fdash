import { SCREEN_LIMITS, type ScreenColumn, type ScreenRow } from "@fdash-app/contracts";
import type { InputMode } from "../layout/layout-policy.ts";
import type { UserAction } from "./screen-session.ts";

/** What a click on a row does besides moving the cursor there. `only`: the row, or the group of a heading, and nothing else. */
export type RowClick = "nothing" | "only" | "toggle" | "range";

/**
 * A table whose rows are selected as in a file list. The selection says what the form beside it changes, and a row forgotten from
 * before would be changed too, so a plain click always begins anew; the device setting "Mouse selection" is for files. A tap opens a
 * row and leaves what was ticked.
 */
export function rowClick(
  input: InputMode,
  { ctrl, shift }: { readonly ctrl: boolean; readonly shift: boolean },
): RowClick {
  if (shift) return "range";
  if (ctrl) return "toggle";
  return input === "fine" ? "only" : "nothing";
}

type Paste = Omit<Extract<UserAction, { type: "paste" }>, "id">;

/**
 * A text from the clipboard as values for cells, as spreadsheets write it: a line for each row, a tab between columns. They go
 * into the cells from the cursor on, to the right and down. One line on a selected row goes into every selected row.
 */
export function pastedCells(
  text: string,
  row: ScreenRow,
  columns: readonly Pick<ScreenColumn, "key">[],
  column: number,
): Paste | undefined {
  const cells = linesOf(text)
    .slice(0, SCREEN_LIMITS.pastedRows)
    .map((line) =>
      line
        .split("\t")
        .slice(0, columns.length - column)
        .map((value) => value.slice(0, SCREEN_LIMITS.label)),
    );
  const width = Math.max(...cells.map(({ length }) => length));
  if (text === "" || width === 0) return undefined;
  return {
    type: "paste",
    row: row.key,
    columns: columns.slice(column, column + width).map(({ key }) => key),
    lines: cells,
    ...(cells.length === 1 && row.selected === true ? { everySelected: true } : {}),
  };
}

const linesOf = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/);

/** How many lines a text from the clipboard has: more than a paste takes are left out, and the user has to hear of it. */
export const linesPasted = (text: string): number => linesOf(text).length;
