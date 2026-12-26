import type { ScreenCell, ScreenColumn, ScreenRow } from "@fdash-app/contracts";

/** A key pressed in a table. */
export interface TablePress {
  /** As the browser names it: `ArrowDown`, `Enter`, `a`. */
  readonly key: string;
  /** Ctrl, or Command on macOS. */
  readonly ctrl: boolean;
  readonly shift: boolean;
}

export interface TablePlace {
  readonly at: number;
  /** The place of the column, where the cursor moves from cell to cell. */
  readonly column: number;
}

export interface TableShape {
  readonly rowCount: number;
  readonly columns: readonly Pick<ScreenColumn, "key" | "editable">[];
  readonly pageRows: number;
  readonly cursor: TablePlace;
  /** The row under the cursor, when it is known. */
  readonly row: ScreenRow | undefined;
  /** Rows are selected as in a file list (`table.selection`). */
  readonly selectsRows: boolean;
  /** Some row that is known is selected. */
  readonly hasSelected: boolean;
}

export type TableStep =
  /** `extends`: the rows from where the cursor was placed last up to there are selected, and only they. */
  | ({ readonly do: "move"; readonly extends?: true } & TablePlace)
  | { readonly do: "open" }
  /** `goesOn`: the cursor goes down after it. */
  | { readonly do: "tick"; readonly selected: boolean; readonly goesOn?: true }
  | { readonly do: "all"; readonly selected: boolean }
  /** The value of the cell goes into every selected row. */
  | { readonly do: "fill" }
  /** The user interface hears of it as a copy or a paste; nobody else should. */
  | { readonly do: "clipboard" }
  | { readonly do: "fold"; readonly collapsed: boolean }
  /**
   * `text`: what was typed, which takes the place of the old value. `composes`: the key begins a letter that takes several keys;
   * the field has to have the focus before the next one, and takes the place of the old value.
   */
  | { readonly do: "edit"; readonly text?: string; readonly composes?: true }
  | { readonly do: "menu" };

/** A table with a column that can be edited is worked in like a spreadsheet: the cursor stands on a cell. */
export const hasCellCursor = ({ columns }: Pick<TableShape, "columns">): boolean =>
  columns.some(({ editable }) => editable === true);

export const canEdit = ({ row, columns, cursor }: TableShape): boolean =>
  row !== undefined &&
  row.heading !== true &&
  columns[cursor.column]?.editable === true &&
  !isReadOnly(row.cells[cursor.column]);

const isReadOnly = (cell: ScreenCell | string | undefined) =>
  typeof cell === "object" && cell.readOnly === true;

/**
 * What a key does in a table, the same in every user interface; `undefined`: nothing, the key is for others.
 *
 * Enter edits a cell that can be edited and opens the row elsewhere. Left and Right fold a row where the cursor stands on
 * whole rows, or on a heading. Where rows are selected as in a file list, Shift with a key that moves up or down selects.
 */
export function tableStep({ key, ctrl, shift }: TablePress, shape: TableShape): TableStep | undefined {
  const { cursor, rowCount, pageRows, row, columns } = shape;
  const isOnCell = hasCellCursor(shape) && row?.heading !== true;
  const to = (at: number, column = cursor.column): TableStep | undefined =>
    rowCount === 0
      ? undefined
      : {
          do: "move",
          at: within(at, rowCount),
          column: within(column, columns.length),
          ...(shift && shape.selectsRows && at !== cursor.at ? { extends: true } : {}),
        };
  const canSelect = row?.selected !== undefined;
  switch (key) {
    case "ArrowUp":
      return to(cursor.at - 1);
    case "ArrowDown":
      return to(cursor.at + 1);
    case "PageUp":
      return to(cursor.at - pageRows);
    case "PageDown":
      return to(cursor.at + pageRows);
    case "Home":
      return isOnCell && !ctrl ? to(cursor.at, 0) : to(0);
    case "End":
      return isOnCell && !ctrl ? to(cursor.at, columns.length - 1) : to(rowCount - 1);
    case "ArrowLeft":
    case "ArrowRight":
      return isOnCell ? to(cursor.at, cursor.column + (key === "ArrowLeft" ? -1 : 1)) : fold(row, key);
    case "Enter":
      // With Ctrl it presses the main button of the screen (`shortcutOf`).
      if (ctrl) return undefined;
      if (canEdit(shape)) return { do: "edit" };
      return row?.opens === true ? { do: "open" } : undefined;
    case "F2":
      return canEdit(shape) ? { do: "edit" } : undefined;
    case "Delete":
    case "Backspace":
      return canEdit(shape) ? { do: "edit", text: "" } : undefined;
    case " ":
      return canSelect ? { do: "tick", selected: row.selected !== true } : undefined;
    case "Insert":
      return canSelect && !ctrl && !shift
        ? { do: "tick", selected: row.selected !== true, goesOn: true }
        : undefined;
    case "Escape":
      return shape.selectsRows && shape.hasSelected ? { do: "all", selected: false } : undefined;
    case "ContextMenu":
      return { do: "menu" };
    case "F10":
      return shift ? { do: "menu" } : undefined;
    // An accent, or an input method for Chinese, Japanese or Korean.
    case "Dead":
    case "Process":
      return canEdit(shape) ? { do: "edit", composes: true } : undefined;
    default:
      if (ctrl) return withCtrl(key.toLowerCase(), shape);
      return key.length === 1 && canEdit(shape) ? { do: "edit", text: key } : undefined;
  }
}

function withCtrl(key: string, shape: TableShape): TableStep | undefined {
  switch (key) {
    case "a":
      return { do: "all", selected: true };
    case "d":
      return shape.selectsRows && canEdit(shape) ? { do: "fill" } : undefined;
    case "c":
    case "v":
      return hasCellCursor(shape) ? { do: "clipboard" } : undefined;
    default:
      return undefined;
  }
}

const within = (at: number, count: number) => Math.max(0, Math.min(count - 1, at));

function fold(row: ScreenRow | undefined, key: string): TableStep | undefined {
  const collapsed = key === "ArrowLeft";
  return row?.collapsed === undefined || row.collapsed === collapsed ? undefined : { do: "fold", collapsed };
}

/** Where the cursor goes when an edit ended: down after Enter, to the next cell that can be edited after Tab. */
export function afterEdit(
  how: "enter" | "tab" | "backTab" | "escape" | "blur",
  { cursor, rowCount, columns }: TableShape,
): TablePlace {
  if (how === "enter") return { ...cursor, at: within(cursor.at + 1, rowCount) };
  if (how !== "tab" && how !== "backTab") return cursor;
  const step = how === "tab" ? 1 : -1;
  const own = [...columns.keys()].filter((at) => columns[at]?.editable === true);
  const next = own.indexOf(cursor.column) + step;
  const inRow = own[next];
  if (inRow !== undefined && next >= 0) return { at: cursor.at, column: inRow };
  const at = cursor.at + step;
  if (at < 0 || at >= rowCount) return cursor;
  return { at, column: (how === "tab" ? own[0] : own.at(-1)) ?? cursor.column };
}
