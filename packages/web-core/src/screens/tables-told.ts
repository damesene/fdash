import type { CarriedTable } from "@fdash-app/contracts";
import { elementOf, type RowWindow, type ScreenDescription } from "./description.ts";
import { Latest } from "./latest.ts";
import type { Unnumbered } from "./outbox.ts";
import { FIRST_ROWS, rowsWanted } from "./rows-wanted.ts";
import { NEW_TABLE, type TableView, tableAfter } from "./table-view.ts";
import type { RowGoneTo } from "./unstored.ts";

type Window = Pick<RowWindow, "from" | "count">;

/** How the plugin hears of tables. */
export interface TablesSay {
  /** The user went to another row. */
  readonly step: (message: Unnumbered) => number;
  readonly rows: (message: Unnumbered) => number;
}

/** What the plugin knows of the tables of a screen: where their cursors stand, and which rows are in view. */
export class TablesTold {
  readonly #say: TablesSay;
  #views: ReadonlyMap<string, TableView>;
  readonly #cursors = new Latest<string>();
  /** Tables whose cursor stands on a row that the plugin does not know of: the row was not known yet, or came under it by itself. */
  readonly #ahead = new Set<string>();
  /** How many moves of a cursor wait for their turn. */
  readonly #untold = new Map<string, number>();
  readonly #windows = new Latest<Window>();
  readonly #asked: Map<string, RowWindow>;

  /** `carried`: the tables as the window left them that had this session before. */
  constructor(say: TablesSay, carried: readonly CarriedTable[] = []) {
    this.#say = say;
    this.#views = new Map(carried.map(({ id, at, row, isTall }) => [id, { cursor: { at, row }, isTall }]));
    this.#asked = new Map(carried.flatMap(({ id, asked }) => (asked === undefined ? [] : [[id, asked]])));
  }

  get views(): ReadonlyMap<string, TableView> {
    return this.#views;
  }

  /** For the window that goes on with this session. */
  carried(): CarriedTable[] {
    return [...this.#views].map(([id, { cursor, isTall }]) => {
      const { at, row } = cursor;
      const asked = this.#asked.get(id);
      return {
        id,
        at,
        isTall,
        ...(row === undefined ? {} : { row }),
        ...(asked === undefined ? {} : { asked }),
      };
    });
  }

  /** The rows that were asked for last, by their table. */
  get asked(): ReadonlyMap<string, RowWindow> {
    return this.#asked;
  }

  /**
   * The tables after an update. Answers the row that came under a cursor by itself, when it did. `isLater`: other steps wait for
   * their turn, so the plugin hears of a known row by `tellMove`.
   */
  updated(
    before: ScreenDescription,
    screen: ScreenDescription,
    answers: number,
    isLater: boolean,
  ): RowGoneTo | undefined | "same" {
    const views = new Map<string, TableView>();
    let pushed: RowGoneTo | undefined | "same" = "same";
    for (const [id, rows] of screen.rows) {
      const table = elementOf(screen, id, "table");
      if (table === undefined) continue;
      const isAhead = this.#untold.has(id) || this.#ahead.has(id) || this.#cursors.isAhead(id, answers);
      const known = this.#views.get(id);
      // Before the first drawing only the window before this one can have known it: it is still the same table.
      const old = before.version === 0 && known !== undefined ? table : elementOf(before, id, "table");
      // A table that comes back begins at its top, for the plugin too.
      if (old === undefined) this.#forget(id);
      const view = old === undefined ? NEW_TABLE : (known ?? NEW_TABLE);
      const next = tableAfter(view, table, old, rows, !isAhead);
      views.set(id, next);
      if (table.rowCount === 0) this.#ahead.delete(id);
      // Its row went and another one came under it: the plugin hears of that one as if the user had gone there.
      const { row } = next.cursor;
      const isPushed = view.cursor.row !== undefined && row !== view.cursor.row;
      if (!isPushed || row === table.cursor?.row || table.followsCursor !== true) continue;
      if (isLater && row !== undefined) this.#willTell(id);
      else this.#ahead.add(id);
      pushed = row === undefined ? undefined : { table: id, row, cursor: row };
    }
    this.#views = views;
    return pushed;
  }

  /** The same place after the plugin put the cursor elsewhere, which the user sees now. */
  withCursorNow(goneTo: RowGoneTo): RowGoneTo {
    const now = this.#views.get(goneTo.table)?.cursor.row;
    if (goneTo.cursor === undefined || now === undefined || now === goneTo.cursor) return goneTo;
    return { ...goneTo, row: goneTo.row === goneTo.cursor ? now : goneTo.row, cursor: now };
  }

  /** Says what was kept back until this answer. */
  answered(screen: ScreenDescription, answers: number): void {
    for (const [table, row] of this.#cursors.answered(answers)) this.#tellCursor(screen, table, row);
    for (const table of this.#ahead)
      if (!this.#untold.has(table)) this.#tellCursor(screen, table, this.#views.get(table)?.cursor.row);
    for (const [table, wanted] of this.#windows.answered(answers)) this.#ask(table, wanted);
  }

  /** Puts the cursor of a table on a row. Answers whether it moved, with the key of the row when that is known. */
  moveTo(
    screen: ScreenDescription,
    table: string,
    at: number,
  ): { readonly row: string | undefined } | undefined {
    const view = this.#views.get(table) ?? NEW_TABLE;
    const rowCount = elementOf(screen, table, "table")?.rowCount ?? 0;
    const row = screen.rows.get(table)?.get(at)?.key;
    const isSame = at === view.cursor.at && row === view.cursor.row;
    if (at < 0 || at >= rowCount || isSame) return undefined;
    this.#willTell(table);
    this.#views = new Map(this.#views).set(table, { ...view, cursor: { at, row } });
    return { row };
  }

  /** Tells of a move that `moveTo` made, once its turn has come. */
  tellMove(screen: ScreenDescription, table: string, row: string | undefined): void {
    const others = (this.#untold.get(table) ?? 1) - 1;
    if (others > 0) this.#untold.set(table, others);
    else this.#untold.delete(table);
    // Another row came under the cursor meanwhile: the plugin hears of that one next.
    const isPushed = this.#ahead.has(table);
    this.#tellCursor(screen, table, row);
    if (isPushed) this.#ahead.add(table);
  }

  #tellCursor(screen: ScreenDescription, table: string, row: string | undefined): void {
    if (elementOf(screen, table, "table")?.followsCursor !== true) return;
    if (row === undefined) {
      this.#ahead.add(table);
      return;
    }
    this.#ahead.delete(table);
    if (!this.#cursors.offer(table, row)) return;
    this.#cursors.sent(table, this.#say.step({ type: "cursor", id: table, seen: screen.version, row }));
  }

  /** The rows that are in view now, from `first` up to `end`. */
  show(screen: ScreenDescription, table: string, first: number, end: number): void {
    const element = elementOf(screen, table, "table");
    if (element === undefined) return;
    const wanted = rowsWanted({ first, end }, element.rowCount, this.#asked.get(table) ?? FIRST_ROWS);
    if (wanted !== undefined && this.#windows.offer(table, wanted)) this.#ask(table, wanted);
  }

  /** Whether the plugin still has to follow a cursor. */
  isMoving(answers: number): boolean {
    return [...this.#views].some(
      ([id, { cursor }]) =>
        this.#cursors.isWaiting(id) || (this.#ahead.has(id) && this.#isRowComing(id, cursor.at, answers)),
    );
  }

  /** The plugin may describe fewer rows than it said, and then a row never comes. */
  #isRowComing(table: string, at: number, answers: number): boolean {
    const { from, count, n } = this.#asked.get(table) ?? FIRST_ROWS;
    const isAnswered = n <= answers && at >= from && at < from + count;
    return at >= 0 && !isAnswered;
  }

  #willTell(table: string): void {
    this.#untold.set(table, (this.#untold.get(table) ?? 0) + 1);
  }

  #ask(table: string, wanted: Window): void {
    const n = this.#say.rows({ type: "rows", id: table, ...wanted });
    this.#windows.sent(table, n);
    this.#asked.set(table, { ...wanted, n });
  }

  #forget(id: string): void {
    this.#asked.delete(id);
    this.#cursors.forget(id);
    this.#ahead.delete(id);
    this.#windows.forget(id);
  }
}
