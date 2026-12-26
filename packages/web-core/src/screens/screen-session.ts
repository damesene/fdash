import {
  SCREEN_LIMITS,
  type ScreenCall,
  type ScreenMessage,
  type ScreenUpdate,
  type ScreenUserMessage,
} from "@fdash-app/contracts";
import {
  elementOf,
  follows,
  kept,
  labelOf,
  NOTHING_DESCRIBED,
  type RowWindow,
  type ScreenDescription,
  withUpdate,
} from "./description.ts";
import { type ClosedDialogs, stillClosed, unaskedDialogs, withoutClosed } from "./dialogs.ts";
import { cellKey, type Draft, type DraftValue, type ScreenCellPlace, textProblem } from "./drafts.ts";
import { Latest } from "./latest.ts";
import { type ScreenNews, type ScreenNotice, withNews } from "./notices.ts";
import type { Unnumbered } from "./outbox.ts";
import { FIRST_ROWS, rowsWanted } from "./rows-wanted.ts";
import { idsInDetails, structureProblem } from "./structure.ts";
import { knownRow, NEW_TABLE, type TableView, tableAfter } from "./table-view.ts";

/** What a user interface draws. A new object for every change, so a drawing may compare. */
export interface ScreenView {
  readonly screen: ScreenDescription;
  /** By the id of a field, or by `cellKey`: what stands there instead of the plugin's value. */
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly tables: ReadonlyMap<string, TableView>;
  /** Sections the user folded or opened. */
  readonly folded: ReadonlyMap<string, boolean>;
  /** What fdash itself has to tell, above the screen. */
  readonly notices: readonly ScreenNotice[];
  /** Dialogs that came by themselves: they must not take a key that was meant for something else. */
  readonly unasked: ReadonlySet<string>;
}

/** What an update asks of fdash, or why the screen it describes cannot be drawn. */
export type UpdateResult =
  | { readonly ok: true; readonly calls: readonly ScreenCall[] }
  | { readonly ok: false; readonly problem: string };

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
    notices: [],
    unasked: new Set(),
  };
  /** As the plugin described it, with the dialogs the user closed. */
  #described: ScreenDescription = NOTHING_DESCRIBED;
  #closed: ClosedDialogs = new Map();
  /** The last message the plugin has answered, and the last press. */
  #answers = 0;
  #pressed = 0;
  /** The last messages that may have led to another record: from a table, and from anywhere outside the details. */
  #movedAt = 0;
  #actedAt = 0;
  #notices = 0;
  readonly #changes = new Latest<Draft>();
  readonly #cursors = new Latest<string>();
  /** Tables whose cursor stands on a row that the plugin does not know of: the row was not known yet, or came under it by itself. */
  readonly #cursorsAhead = new Set<string>();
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

  /** Takes an update of the plugin. */
  update(update: ScreenUpdate): UpdateResult {
    const { answers, calls = [] } = update;
    const before = this.#described;
    if (!follows(before, update)) {
      if (update.version > before.version && !this.#isRepeating) this.repeat();
      return { ok: true, calls };
    }
    if (update.whole === true) this.#isRepeating = false;
    const screen = withUpdate(before, update, this.#asked);
    const problem = screen.elements === before.elements ? undefined : structureProblem(screen);
    if (problem !== undefined) return { ok: false, problem };
    const cursorsHeld = new Set([...screen.rows.keys()].filter((id) => this.#isCursorAhead(id, answers)));
    const isAnswer = this.#pressed > this.#answers && this.#pressed <= answers;
    this.#described = screen;
    this.#answers = answers;
    this.#closed = stillClosed(this.#closed, screen, { pressed: this.#pressed, answers });
    this.#view = {
      ...this.#view,
      screen: withoutClosed(screen, this.#closed),
      tables: this.#tablesAfter(before, screen, cursorsHeld),
      folded: kept(this.#view.folded, screen, before),
      unasked: unaskedDialogs(this.#view.unasked, before, screen, isAnswer),
    };
    this.#answered(answers, before);
    this.#onChange();
    return { ok: true, calls };
  }

  /** Something was lost, perhaps also what was asked for before: asks for the whole screen. */
  repeat(): void {
    this.#isRepeating = true;
    this.#say({ type: "repeat" });
  }

  /** Tells the user something above the screen. */
  tell(news: ScreenNews): void {
    this.#note(news);
    this.#onChange();
  }

  /** fdash did not take a message to the plugin: what was typed or pasted with it is told as lost. */
  refused(message: ScreenMessage): void {
    const isTyped = message.type === "change" || message.type === "edit";
    if (!isTyped && message.type !== "paste") return;
    const element = this.#described.elements.get(message.id);
    const label = labelOf(element);
    const text = message.type === "paste" ? message.lines.join("\n") : String(message.value);
    this.tell({ kind: "notStored", label, text });
  }

  /** The user has read a notice. */
  forget(n: number): void {
    this.#view = { ...this.#view, notices: this.#view.notices.filter((notice) => notice.n !== n) };
    this.#onChange();
  }

  /**
   * The user changed a field. It keeps its value while the plugin has not answered a step that may lead to another record:
   * what still stands there is not what the user went to.
   */
  change(id: string, value: DraftValue): void {
    const element = this.#view.screen.elements.get(id);
    if (this.#isLeaving(id)) {
      this.#onChange();
      return;
    }
    const problem =
      element?.type === "textField" && typeof value === "string"
        ? textProblem(element, value, SCREEN_LIMITS.text)
        : undefined;
    if (element !== undefined) this.#type(id, problem === undefined ? { value } : { value, problem });
  }

  /** The user edited a cell. */
  edit(cell: ScreenCellPlace, value: string): void {
    const { table, column } = cell;
    const described = elementOf(this.#view.screen, table, "table")?.columns.find(({ key }) => key === column);
    const problem = described === undefined ? undefined : textProblem(described, value, SCREEN_LIMITS.label);
    this.#type(cellKey(cell), problem === undefined ? { cell, value } : { cell, value, problem });
  }

  /** Everything else the user does. What was typed before goes first, as the plugin may build on it. */
  act(action: UserAction): void {
    this.#sendHeld();
    const n = this.#say({ ...action, seen: this.#view.screen.version });
    const { screen } = this.#view;
    const { type, id } = action;
    if (type === "press" || type === "open" || type === "submit") this.#pressed = n;
    const isInTable = screen.elements.get(id)?.type === "table" && (type === "select" || type === "open");
    if (isInTable) this.#movedAt = n;
    if (!idsInDetails(screen).has(id)) this.#actedAt = n;
    if (type !== "dismiss" || elementOf(screen, id, "dialog") === undefined) return;
    this.#closed = new Map(this.#closed).set(id, n);
    this.#view = { ...this.#view, screen: withoutClosed(this.#described, this.#closed) };
    this.#onChange();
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

  #isCursorAhead(table: string, answers: number): boolean {
    return this.#cursorsAhead.has(table) || this.#cursors.isAhead(table, answers);
  }

  #sendHeld(): void {
    for (const [key, change] of this.#changes.flush()) this.#send(key, change);
  }

  /** Whether the plugin still has to say what stands in a field after a step of the user. */
  #isLeaving(id: string): boolean {
    const { rows } = this.#view.screen;
    const isMoving = (table: string) => this.#cursorsAhead.has(table) || this.#cursors.isWaiting(table);
    if (this.#movedAt > this.#answers || [...rows.keys()].some(isMoving)) return true;
    return this.#actedAt > this.#answers && idsInDetails(this.#view.screen).has(id);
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
      const next = tableAfter(view, table, old, rows, !isAhead.has(id));
      tables.set(id, next);
      // Its row went and another one came under it: the plugin hears of that one as if the user had gone there.
      const isPushed = view.cursor.row !== undefined && next.cursor.row !== view.cursor.row;
      if (isPushed && next.cursor.row !== table.cursor?.row && table.followsCursor === true)
        this.#cursorsAhead.add(id);
    }
    return tables;
  }

  #forgetTable(id: string): void {
    this.#asked.delete(id);
    this.#cursors.forget(id);
    this.#cursorsAhead.delete(id);
    this.#windows.forget(id);
  }

  #answered(answers: number, before: ScreenDescription): void {
    for (const [key, change] of this.#changes.answered(answers)) this.#send(key, change);
    const drafts = new Map(this.#view.drafts);
    for (const [key, draft] of drafts) {
      const place = this.#placeOf(key, draft, before);
      const isDone = !this.#changes.isWaiting(key) && draft.problem === undefined && !place.isRefused;
      if (isDone || !place.isThere) {
        if (!place.isThere) this.#tellLost(key, draft, before);
        drafts.delete(key);
        this.#changes.forget(key);
      }
    }
    if (drafts.size !== this.#view.drafts.size) this.#view = { ...this.#view, drafts };
    // The cursors come after what was typed before them.
    for (const [table, row] of this.#cursors.answered(answers)) this.#tellCursor(table, row);
    for (const table of this.#cursorsAhead) this.#tellCursor(table, this.#view.tables.get(table)?.cursor.row);
    for (const [table, wanted] of this.#windows.answered(answers)) this.#ask(table, wanted);
  }

  /** What was typed into something that is gone and the plugin never heard of: it was held back, was no number or too long. */
  #tellLost(key: string, { cell, value, problem }: Draft, before: ScreenDescription): void {
    const id = cell?.table ?? key;
    if (!this.#changes.isHeld(key) && (problem === undefined || !idsInDetails(before).has(id))) return;
    const element = before.elements.get(id);
    const label = labelOf(element);
    this.#note({ kind: "notStored", label, text: String(value), problem });
  }

  #note(news: ScreenNews): void {
    this.#notices += 1;
    this.#view = { ...this.#view, notices: withNews(this.#view.notices, this.#notices, news) };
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
    if (elementOf(this.#view.screen, table, "table")?.followsCursor !== true) return;
    this.#sendHeld();
    if (row === undefined) {
      this.#cursorsAhead.add(table);
      return;
    }
    this.#cursorsAhead.delete(table);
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
