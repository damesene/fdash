import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import type { InputMode } from "../layout/layout-policy.ts";
import {
  type CellEdit,
  type CellEditor,
  cellEdit,
  changedCell,
  editProblem,
  placeOfEdit,
  textInCell,
} from "./cell-edit.ts";
import type { ScreenSession } from "./screen-session.ts";
import type { ScreenView } from "./screen-view.ts";
import {
  afterEdit,
  canEdit,
  hasCellCursor,
  type TablePlace,
  type TablePress,
  type TableShape,
  type TableStep,
  tableStep,
} from "./table-keys.ts";
import type { TableRoom } from "./table-room.ts";
import { linesPasted, pastedCells, rowClick } from "./table-selection.ts";
import type { UserAction } from "./user-action.ts";

/** What the hands work on, as it is now. */
export interface TableAround {
  readonly view: ScreenView;
  /** `undefined` while the plugin hears nothing. */
  readonly session: ScreenSession | undefined;
  /** Nothing is edited in a column that is away; the details are for that. */
  readonly room: Pick<TableRoom, "isNarrow" | "away">;
  readonly input: InputMode;
}

/**
 * What a key led to. `mine`: the table took it. `composes`: a field appeared that hears the rest of this key, so it must not be
 * stopped. `clipboard`: a copy or a paste follows. `menuAt`: the menu of this row opens.
 */
export interface KeyTaken {
  readonly is: "mine" | "composes" | "clipboard";
  readonly menuAt?: number;
}

type Keys = Pick<TablePress, "ctrl" | "shift">;
type Table = ScreenElementOf<"table">;
const NO_ROWS: ReadonlyMap<number, ScreenRow> = new Map();

/**
 * What the user's hands do in one table: where the cursor stands in a row, which rows a range takes, which cell is edited. It has
 * no drawing in it: `tableStep` and `rowClick` say what a key or a click means, and this does it.
 */
export class TableHands {
  readonly #id: string;
  readonly #around: () => TableAround;
  readonly #onChange: () => void;
  #column = 0;
  #cursorAsked = 0;
  /** The row a range begins at: where the cursor was placed or a row was selected last. */
  #from: string | undefined;
  /** A range up to a row that is not known yet; it is selected once the row comes. */
  #awaited: number | undefined;
  #edit: CellEdit | undefined;

  /** `onChange`: the cursor or the edited cell is another one, so the table is drawn again. */
  constructor(id: string, around: () => TableAround, onChange: () => void) {
    this.#id = id;
    this.#around = around;
    this.#onChange = onChange;
  }

  /** The row under the cursor, and the column where it moves from cell to cell. */
  get cursor(): { readonly at: number; readonly column: string | undefined } {
    const table = this.#table;
    if (table === undefined) return { at: 0, column: undefined };
    const column = hasCellCursor(this.#shapeAt(table, 0)) ? table.columns[this.#column]?.key : undefined;
    return { at: this.#at, column };
  }

  /**
   * How often a key asked for the cursor, also where it stays (Home on the first row, a cell that is edited, a menu): the
   * table shows it then.
   */
  get cursorAsked(): number {
    return this.#cursorAsked;
  }

  get editor(): CellEditor | undefined {
    const [edit, table] = [this.#edit, this.#table];
    if (edit === undefined || table?.columns[edit.column] === undefined) return undefined;
    const place = placeOfEdit(edit, this.#rows, table.rowCount);
    return { ...edit, index: place === "gone" ? edit.index : place, problem: editProblem(table, edit) };
  }

  /** Rows came or went. */
  rowsChanged(): void {
    if (this.#awaited !== undefined && this.#rows.has(this.#awaited)) this.#selectTo(this.#awaited);
    if (this.#edit === undefined) return;
    const index = placeOfEdit(this.#edit, this.#rows, this.#table?.rowCount ?? 0);
    // The plugin says that the text was not stored.
    if (index === "gone") this.leave();
    else this.#edit = { ...this.#edit, index };
  }

  /** The table goes away: what is typed into a cell counts. */
  leave(): void {
    if (this.#edit !== undefined) this.endEdit("blur");
  }

  key(press: TablePress, pageRows: number): KeyTaken | undefined {
    const table = this.#table;
    const step = table && tableStep(press, this.#shapeAt(table, this.#at, pageRows));
    if (table === undefined || step === undefined) return undefined;
    if (step.do === "clipboard") return { is: "clipboard" };
    if (step.do === "menu") {
      this.#askForCursor();
      return { is: "mine", menuAt: this.#at };
    }
    this.#take(step, table);
    return { is: step.do === "edit" && step.composes === true ? "composes" : "mine" };
  }

  /** A click on a row, or a tap; `column`: the key of the one below it. */
  press(index: number, column: string | undefined, keys: Keys): void {
    const to = { at: index, column: this.#placeOf(column) };
    const row = this.#rows.get(index);
    const isSelected = this.#table?.selection === "rows" && row?.selected !== undefined;
    const click = isSelected ? rowClick(this.#around().input, keys) : "nothing";
    if (click === "range") {
      this.#selectTo(index);
      this.#moveTo(to);
      return;
    }
    if (click === "toggle") this.tick(index);
    else if (click === "only" && row !== undefined) this.#selectOnly(row);
    this.#place(to);
  }

  /** A double-click, or a tap. */
  open(index: number, column: string | undefined): void {
    const [row, table] = [this.#rows.get(index), this.#table];
    if (row === undefined || table === undefined) return;
    const cursor = { at: index, column: this.#placeOf(column) };
    const isEditable = canEdit({ ...this.#shapeAt(table, index), cursor });
    if (isEditable && !(this.#around().room.isNarrow && row.opens === true))
      this.#beginEdit(index, cursor.column);
    else if (row.opens === true) this.#act({ type: "open", id: this.#id, row: row.key });
    else if (row.heading === true && row.collapsed !== undefined) this.fold(index, !row.collapsed);
  }

  /** `isRange`: with every row since the last one, as they were all ticked. */
  tick(index: number, isRange = false): void {
    const row = this.#rows.get(index);
    if (row === undefined) return;
    const begin = isRange ? this.#from : undefined;
    this.#from = row.key;
    const range = begin === undefined ? { row: row.key } : { row: begin, to: row.key };
    this.#act({ type: "select", id: this.#id, ...range, selected: row.selected !== true });
  }

  fold(index: number, collapsed: boolean): void {
    const row = this.#rows.get(index);
    if (row !== undefined) this.#act({ type: "collapse", id: this.#id, row: row.key, collapsed });
  }

  /** The user asks for the menu of a row; answers the row it is for, when it has one. */
  menuAt(index: number): ScreenRow | undefined {
    const row = this.#rows.get(index);
    if (row === undefined) return undefined;
    const isForSelected = this.#table?.menu !== undefined && row.selected !== undefined;
    if (!isForSelected && (row.actions ?? []).length === 0) return undefined;
    // The menu is for the selected rows, so the row it was opened at has to be one of them.
    if (isForSelected && row.selected !== true) this.#selectOnly(row);
    this.#place({ at: index, column: this.#column });
    return row;
  }

  type(value: string): void {
    if (this.#edit === undefined) return;
    this.#edit = { ...this.#edit, value };
    this.#onChange();
  }

  endEdit(how: Parameters<typeof afterEdit>[0]): void {
    const [edit, table] = [this.#edit, this.#table];
    this.#edit = undefined;
    if (edit === undefined) return;
    if (table === undefined) {
      if (how !== "escape" && edit.value !== edit.before)
        this.#around().session?.tell({ kind: "notStored", label: edit.title, text: edit.value });
      return;
    }
    const cell = how === "escape" ? undefined : changedCell(table, edit);
    if (cell !== undefined) this.#around().session?.edit(cell, edit.value);
    this.#place(afterEdit(how, this.#shapeAt(table, this.#at)));
    this.#onChange();
  }

  /** The text of the cell under the cursor. */
  copy(): string | undefined {
    const [table, row] = [this.#table, this.#rows.get(this.#at)];
    if (table?.columns[this.#column] === undefined || row === undefined || row.heading === true)
      return undefined;
    return textInCell(table, this.#around().view.drafts, row, this.#column);
  }

  paste(text: string): void {
    const [table, row] = [this.#table, this.#rows.get(this.#at)];
    const paste = table && row && pastedCells(text, row, table.columns, this.#column);
    if (paste === undefined) return;
    this.#act({ ...paste, id: this.#id });
    const [taken, lines] = [paste.lines.length, linesPasted(text)];
    if (taken < lines) this.#around().session?.tell({ kind: "pasteCut", taken, lines });
  }

  get #table(): Table | undefined {
    const table = this.#around().view.screen.elements.get(this.#id);
    return table?.type === "table" ? table : undefined;
  }

  get #rows(): ReadonlyMap<number, ScreenRow> {
    return this.#around().view.screen.rows.get(this.#id) ?? NO_ROWS;
  }

  get #at(): number {
    return this.#around().view.tables.get(this.#id)?.cursor.at ?? 0;
  }

  #act(action: UserAction): void {
    this.#around().session?.act(action);
  }

  #shapeAt({ columns, rowCount, selection }: Table, at: number, pageRows = 1): TableShape {
    const rows = this.#rows;
    const { away } = this.#around().room;
    return {
      rowCount,
      columns: columns.map((one) => (away.has(one.key) ? { key: one.key } : one)),
      pageRows,
      cursor: { at, column: this.#column },
      row: rows.get(at),
      selectsRows: selection === "rows",
      hasSelected: [...rows.values()].some(({ selected }) => selected === true || selected === "some"),
    };
  }

  /** The place of a column that was pressed; beside all of them the cursor stays in its own. */
  #placeOf(key: string | undefined): number {
    const found = this.#table?.columns.findIndex((one) => one.key === key) ?? -1;
    return found < 0 ? this.#column : found;
  }

  #moveTo({ at, column }: TablePlace): void {
    const isOther = column !== this.#column;
    this.#column = column;
    this.#around().session?.cursorTo(this.#id, at);
    if (isOther) this.#onChange();
  }

  /** Moves, and a range begins here. */
  #place(to: TablePlace): void {
    this.#from = this.#rows.get(to.at)?.key;
    this.#awaited = undefined;
    this.#moveTo(to);
  }

  #selectTo(index: number): void {
    const row = this.#rows.get(index);
    this.#from ??= this.#rows.get(this.#at)?.key;
    this.#awaited = row === undefined ? index : undefined;
    if (row === undefined || this.#from === undefined) return;
    this.#act({ type: "select", id: this.#id, row: this.#from, to: row.key, selected: true, only: true });
  }

  #selectOnly({ key }: ScreenRow): void {
    this.#act({ type: "select", id: this.#id, row: key, selected: true, only: true });
  }

  #beginEdit(index: number, column: number, typed?: string): void {
    const [table, row] = [this.#table, this.#rows.get(index)];
    if (table === undefined || row === undefined) return;
    this.#edit = cellEdit(table, this.#around().view.drafts, row, { index, column, typed });
    this.#onChange();
  }

  #askForCursor(): void {
    this.#cursorAsked += 1;
    this.#onChange();
  }

  #take(step: TableStep, table: Table): void {
    const at = this.#at;
    const row = this.#rows.get(at);
    if (step.do === "move") {
      if (step.extends === true) {
        this.#selectTo(step.at);
        this.#moveTo(step);
      } else this.#place(step);
      this.#askForCursor();
      return;
    }
    if (step.do === "all") this.#act({ type: "select", id: this.#id, selected: step.selected });
    if (row === undefined) return;
    if (step.do === "open") this.#act({ type: "open", id: this.#id, row: row.key });
    else if (step.do === "tick") {
      this.tick(at);
      if (step.goesOn) {
        this.#moveTo({ at: Math.min(at + 1, table.rowCount - 1), column: this.#column });
        this.#askForCursor();
      }
    } else if (step.do === "fold") this.fold(at, step.collapsed);
    else if (step.do === "edit") {
      this.#askForCursor();
      this.#beginEdit(at, this.#column, step.text);
    } else if (step.do === "fill") this.#fill(row, table);
  }

  /** The text of the cell under the cursor goes into every selected row. */
  #fill(row: ScreenRow, table: Table): void {
    const [text, key] = [this.copy(), table.columns[this.#column]?.key];
    if (text === undefined || key === undefined) return;
    const cells = { row: row.key, columns: [key], lines: [[text]] };
    this.#act({ type: "paste", id: this.#id, ...cells, everySelected: true });
  }
}
