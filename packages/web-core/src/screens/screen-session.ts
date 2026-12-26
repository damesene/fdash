import type { ScreenCall, ScreenElement, ScreenUpdate, ScreenUserMessage } from "@fdash-app/contracts";
import {
  elementOf,
  follows,
  NOTHING_DESCRIBED,
  type RowWindow,
  type ScreenDescription,
  withUpdate,
} from "./description.ts";
import { cellKey, type Draft, type DraftValue, numberProblem, type ScreenCellPlace } from "./drafts.ts";
import { Latest } from "./latest.ts";
import type { Unnumbered } from "./outbox.ts";
import { FIRST_ROWS, rowsWanted } from "./rows-wanted.ts";
import { knownRow, NEW_TABLE, type TableView, tableAfter } from "./table-view.ts";

/** What a user interface draws. A new object for every change, so a drawing may compare. */
export interface ScreenView {
  readonly screen: ScreenDescription;
  /** By the id of a field, or by `cellKey`: what stands there instead of the plugin's value. */
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly tables: ReadonlyMap<string, TableView>;
  /** Sections the user folded or opened. */
  readonly folded: ReadonlyMap<string, boolean>;
}

type Without<M, K extends PropertyKey> = M extends unknown ? Omit<M, K> : never;
/** What the user did, without the numbers that the session adds. */
export type UserAction = Exclude<
  Without<ScreenUserMessage, "n" | "seen">,
  { readonly type: "change" | "edit" | "cursor" }
>;

/**
 * The state of one opened screen on the side of the user interface, without any drawing (ADR-0050): takes the updates
 * of the plugin and what the user does, and says what to draw and what to tell the plugin.
 *
 * A text is the user's until the plugin has answered it: then the plugin's value stands there, unless the plugin refused
 * it (`refused`), when what was typed stays to be put right.
 */
export class ScreenSession {
  readonly #say: (message: Unnumbered) => number;
  readonly #onChange: () => void;
  #view: ScreenView = {
    screen: NOTHING_DESCRIBED,
    drafts: new Map(),
    tables: new Map(),
    folded: new Map(),
  };
  readonly #changes = new Latest<Draft>();
  readonly #cursors = new Latest<string>();
  readonly #windows = new Latest<Pick<RowWindow, "from" | "count">>();
  readonly #asked = new Map<string, RowWindow>();
  #isRepeating = false;

  /** `say` sends a message and answers its number. */
  constructor(say: (message: Unnumbered) => number, onChange: () => void) {
    this.#say = say;
    this.#onChange = onChange;
  }

  get view(): ScreenView {
    return this.#view;
  }

  /** Takes an update of the plugin and answers what it asks of fdash. */
  update(update: ScreenUpdate): readonly ScreenCall[] {
    const { calls = [] } = update;
    const before = this.#view.screen;
    if (!follows(before, update)) {
      if (update.version > before.version) this.repeat();
      return calls;
    }
    if (update.whole === true) this.#isRepeating = false;
    const screen = withUpdate(before, update, this.#asked);
    const cursorsHeld = new Set(
      [...screen.rows.keys()].filter((id) => this.#cursors.isAhead(id, update.answers)),
    );
    this.#view = {
      ...this.#view,
      screen,
      tables: this.#tablesAfter(before, screen, cursorsHeld),
      folded: kept(this.#view.folded, screen, before),
    };
    this.#answered(update.answers, before);
    this.#onChange();
    return calls;
  }

  /** Something was lost: asks for the whole screen, once. */
  repeat(): void {
    if (this.#isRepeating) return;
    this.#isRepeating = true;
    this.#say({ type: "repeat" });
  }

  /** The user changed a field. */
  change(id: string, value: DraftValue): void {
    const element = this.#view.screen.elements.get(id);
    const problem =
      element?.type === "textField" && typeof value === "string" ? numberProblem(element, value) : undefined;
    if (element !== undefined) this.#type(id, problem === undefined ? { value } : { value, problem });
  }

  /** The user edited a cell. */
  edit(cell: ScreenCellPlace, value: string): void {
    const { table, column } = cell;
    const described = elementOf(this.#view.screen, table, "table")?.columns.find(({ key }) => key === column);
    const problem = described === undefined ? undefined : numberProblem(described, value);
    this.#type(cellKey(cell), problem === undefined ? { cell, value } : { cell, value, problem });
  }

  /** Everything else the user does. What was typed before goes first, as the plugin may build on it. */
  act(action: UserAction): void {
    for (const [key, change] of this.#changes.flush()) this.#send(key, change);
    this.#say({ ...action, seen: this.#view.screen.version });
  }

  /** The user moved the cursor of a table to a place. */
  cursorTo(table: string, at: number): void {
    const view = this.#view.tables.get(table) ?? NEW_TABLE;
    const row = this.#view.screen.rows.get(table)?.get(at)?.key;
    if (at === view.cursor.at && row === view.cursor.row) return;
    this.#setTable(table, { ...view, cursor: { at, row } });
    this.#tellCursor(table, row);
    this.#onChange();
  }

  /** The rows of a table that are in view now, from `first` up to `end`. */
  showRows(table: string, first: number, end: number): void {
    const element = elementOf(this.#view.screen, table, "table");
    if (element === undefined) return;
    const wanted = rowsWanted({ first, end }, element.rowCount, this.#asked.get(table) ?? FIRST_ROWS);
    if (wanted !== undefined && this.#windows.offer(table, wanted)) this.#ask(table, wanted);
  }

  fold(section: string, isFolded: boolean): void {
    this.#view = { ...this.#view, folded: new Map(this.#view.folded).set(section, isFolded) };
    this.#onChange();
  }

  #tablesAfter(
    before: ScreenDescription,
    screen: ScreenDescription,
    isAhead: ReadonlySet<string>,
  ): ReadonlyMap<string, TableView> {
    const tables = new Map<string, TableView>();
    for (const [id, rows] of screen.rows) {
      const table = elementOf(screen, id, "table");
      if (table === undefined) continue;
      const old = elementOf(before, id, "table");
      // A table that comes back begins at its top, for the plugin too.
      if (old === undefined) this.#forgetTable(id);
      const view = old === undefined ? NEW_TABLE : (this.#view.tables.get(id) ?? NEW_TABLE);
      tables.set(id, tableAfter(view, table, old, rows, !isAhead.has(id)));
    }
    return tables;
  }

  #forgetTable(id: string): void {
    this.#asked.delete(id);
    this.#cursors.forget(id);
    this.#windows.forget(id);
  }

  #answered(answers: number, before: ScreenDescription): void {
    for (const [key, change] of this.#changes.answered(answers)) this.#send(key, change);
    const drafts = new Map(this.#view.drafts);
    for (const [key, draft] of drafts) {
      const place = this.#placeOf(key, draft, before);
      const isDone = !this.#changes.isWaiting(key) && draft.problem === undefined && !place.isRefused;
      if (isDone || !place.isThere) {
        drafts.delete(key);
        this.#changes.forget(key);
      }
    }
    if (drafts.size !== this.#view.drafts.size) this.#view = { ...this.#view, drafts };
    for (const [table, row] of this.#cursors.answered(answers)) this.#tellCursor(table, row);
    for (const [table, wanted] of this.#windows.answered(answers)) this.#ask(table, wanted);
  }

  /** Whether the field or cell of a draft is still the same one, and whether its last text was refused. */
  #placeOf(
    key: string,
    { cell: place }: Draft,
    before: ScreenDescription,
  ): { readonly isThere: boolean; readonly isRefused: boolean } {
    const { screen } = this.#view;
    if (place === undefined) {
      const field = screen.elements.get(key);
      const isThere = field !== undefined && field.type === before.elements.get(key)?.type;
      return { isThere, isRefused: isThere && "refused" in field && field.refused === true };
    }
    const { table, row, column } = place;
    const element = elementOf(screen, table, "table");
    const at = element?.columns.findIndex((one) => one.key === column) ?? -1;
    const cell = knownRow(screen, table, row)?.cells[at];
    // A row out of view is not known, which does not mean that it is gone; its draft is settled by the answer.
    return {
      isThere: element !== undefined && at >= 0,
      isRefused: typeof cell === "object" && cell.refused === true,
    };
  }

  #type(key: string, draft: Draft): void {
    this.#view = { ...this.#view, drafts: new Map(this.#view.drafts).set(key, draft) };
    if (draft.problem === undefined && this.#changes.offer(key, draft)) this.#send(key, draft);
    this.#onChange();
  }

  #send(key: string, { cell, value }: Draft): void {
    const seen = this.#view.screen.version;
    const n =
      cell === undefined
        ? this.#say({ type: "change", id: key, seen, value })
        : this.#say({
            type: "edit",
            id: cell.table,
            row: cell.row,
            column: cell.column,
            seen,
            value: String(value),
          });
    this.#changes.sent(key, n);
  }

  #tellCursor(table: string, row: string | undefined): void {
    if (row === undefined || elementOf(this.#view.screen, table, "table")?.followsCursor !== true) return;
    if (!this.#cursors.offer(table, row)) return;
    this.#cursors.sent(table, this.#say({ type: "cursor", id: table, seen: this.#view.screen.version, row }));
  }

  #ask(table: string, wanted: Pick<RowWindow, "from" | "count">): void {
    const n = this.#say({ type: "rows", id: table, ...wanted });
    this.#windows.sent(table, n);
    this.#asked.set(table, { ...wanted, n });
  }

  #setTable(id: string, view: TableView): void {
    this.#view = { ...this.#view, tables: new Map(this.#view.tables).set(id, view) };
  }
}

/** What is known of elements that are still the same ones. */
function kept<T>(
  known: ReadonlyMap<string, T>,
  { elements }: ScreenDescription,
  before: ScreenDescription,
): ReadonlyMap<string, T> {
  const isSame = (now: ScreenElement | undefined, id: string) =>
    now !== undefined && now.type === before.elements.get(id)?.type;
  const after = [...known].filter(([id]) => isSame(elements.get(id), id));
  return after.length === known.size ? known : new Map(after);
}
