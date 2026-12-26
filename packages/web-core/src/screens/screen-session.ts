import type { ScreenCall, ScreenMessage, ScreenUpdate, ScreenUserMessage } from "@fdash-app/contracts";
import { CameAlong } from "./came-along.ts";
import {
  elementOf,
  follows,
  kept,
  labelOf,
  NOTHING_DESCRIBED,
  type ScreenDescription,
  withUpdate,
} from "./description.ts";
import { type ClosedDialogs, stillClosed, unaskedDialogs, withoutClosed } from "./dialogs.ts";
import type { Draft, DraftValue, ScreenCellPlace } from "./drafts.ts";
import { EnteredField } from "./entered-field.ts";
import { detailsPlaces } from "./field-places.ts";
import { type ScreenNews, type ScreenNotice, withNews } from "./notices.ts";
import type { Unnumbered } from "./outbox.ts";
import { Pastes, pastedText } from "./pastes.ts";
import { SessionBefore } from "./session-before.ts";
import {
  type Ahead,
  isThereStill,
  placeOfTyped,
  StepsAhead,
  shownIn,
  type TypedElsewhere,
  textOf,
} from "./steps-ahead.ts";
import { structureProblem } from "./structure.ts";
import type { TableView } from "./table-view.ts";
import { TablesTold } from "./tables-told.ts";
import type { TypedAt } from "./typed-ahead.ts";
import { TypedTexts } from "./typed-texts.ts";
import { type GoneTo, isRowGoneTo, type Unstored } from "./unstored.ts";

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
 * Who owns a typed text at which moment stands in docs/architecture/described-screens-notation.md. In short: no letter is
 * refused; `TypedTexts` keeps it until the plugin has answered it, `StepsAhead` while its record is not here yet.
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
  /** The last message, the last one the plugin has answered, the last press, and the last step that may lead to another record. */
  #said = 0;
  #answers = 0;
  #pressed = 0;
  #steppedAt = 0;
  #notices = 0;
  readonly #texts: TypedTexts;
  readonly #ahead = new StepsAhead();
  readonly #cameAlong = new CameAlong();
  #goneTo: GoneTo;
  readonly #before: SessionBefore;
  readonly #tables: TablesTold;
  readonly #pastes = new Pastes();
  #isRepeating = false;

  /** `say` sends a message and answers its number. */
  constructor(say: (message: Unnumbered) => number, onChange: () => void) {
    this.#say = (message) => {
      this.#said = say(message);
      return this.#said;
    };
    this.#onChange = onChange;
    this.#texts = new TypedTexts(this.#say, (news) => this.#note(news));
    this.#tables = new TablesTold({ step: (message) => this.#sayStep(message), rows: this.#say });
    this.#before = new SessionBefore(this.#texts, {
      note: (news) => this.#note(news),
      drop: (n) => this.#drop(n),
    });
  }

  get view(): ScreenView {
    return this.#view;
  }

  /** The plugin has answered everything, and nothing waits to be said. */
  get isSettled(): boolean {
    return this.#ahead.isEmpty && !this.#texts.isBusy && this.#answers >= this.#said;
  }

  /** Something the user typed waits for its record, so it cannot be sent yet. */
  get isAhead(): boolean {
    return !this.#ahead.isEmpty;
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
    const screen = withUpdate(before, update, this.#tables.asked);
    const problem = screen.elements === before.elements ? undefined : structureProblem(screen);
    if (problem !== undefined) return { ok: false, problem };
    const isAnswer = this.#pressed > this.#answers && this.#pressed <= answers;
    const pushed = this.#tables.updated(before, screen, answers, this.isAhead);
    if (pushed !== "same") {
      this.#goneTo = pushed;
      if (pushed !== undefined && this.isAhead) this.#moved(pushed.table, pushed.row);
    }
    if (isRowGoneTo(this.#goneTo)) this.#goneTo = this.#tables.withCursorNow(this.#goneTo);
    this.#described = screen;
    this.#answers = answers;
    this.#pastes.answered(answers);
    this.#closed = stillClosed(this.#closed, screen, { pressed: this.#pressed, answers });
    this.#view = {
      ...this.#view,
      screen: withoutClosed(screen, this.#closed),
      tables: this.#tables.views,
      folded: kept(this.#view.folded, screen, before),
      unasked: unaskedDialogs(this.#view.unasked, before, screen, isAnswer),
    };
    this.#texts.answered(answers, before, this.#view.screen);
    this.#cameAlong.keepOnly(screen.elements);
    // The cursors come after what was typed before them.
    this.#tables.answered(this.#view.screen, answers);
    this.#before.putBack(this.#view.screen);
    this.#goOn();
    this.#changed();
    return { ok: true, calls };
  }

  /** Something was lost, perhaps also what was asked for before: asks for the whole screen. */
  repeat(): void {
    this.#isRepeating = true;
    this.#say({ type: "repeat" });
  }

  /** Takes over what was typed in the session before this one, whose plugin did not answer it. Comes before the first update. */
  goOnFrom(before: ScreenSession): void {
    const { notices } = before.view;
    this.#notices = notices.at(-1)?.n ?? 0;
    this.#view = { ...this.#view, notices };
    this.#before.take(before.unstored());
  }

  /** What was typed or pasted and has no answer. */
  unstored(): readonly Unstored[] {
    const { screen } = this.#view;
    return [...this.#texts.unstored(screen), ...this.#ahead.unstored(), ...this.#pastes.unstored(screen)];
  }

  /** Says what is kept back, as no answer can be waited for any more. */
  flush(): void {
    this.#texts.sendHeld();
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
    const label = labelOf(this.#described.elements.get(message.id));
    const text = message.type === "paste" ? pastedText(message.lines) : String(message.value);
    this.tell({ kind: "notStored", label, text });
  }

  /** The user has read a notice. */
  forget(n: number): void {
    this.#drop(n);
    this.#onChange();
  }

  /** The user changed a field. `at`: where in its text, as far as the user interface knows it. */
  change(id: string, typed: DraftValue, typedAt?: TypedAt): void {
    const { screen, drafts } = this.#view;
    const element = screen.elements.get(id);
    if (element === undefined) return;
    this.#before.isOver();
    const isEarly = detailsPlaces(screen).placeOf.has(id) && (this.isAhead || this.#isUnderWay);
    // On the way to another record nothing of this one is undone any more.
    const isStaying = !isEarly || this.#goneTo === "anywhere";
    const [value, at] = isStaying ? this.#cameAlong.meant(id, typed, typedAt) : [typed, typedAt];
    if (isEarly) {
      this.#ahead.type(screen, drafts, { element, value, at, goneTo: this.#goneTo });
      this.#goOn();
    } else this.#type(id, value);
    this.#changed();
  }

  /** The user edited a cell. */
  edit(cell: ScreenCellPlace, value: string): void {
    this.#before.isOver();
    this.#type(cell, value);
    this.#changed();
  }

  /** Everything else the user does. What was typed before goes first, as the plugin may build on it. */
  act(action: UserAction): void {
    const { screen } = this.#view;
    const { type, id } = action;
    this.#before.isOver();
    const isRow = (type === "select" || type === "open") && screen.elements.get(id)?.type === "table";
    const row = !isRow ? undefined : type === "select" ? (action.to ?? action.row) : action.row;
    const place = type === "submit" ? detailsPlaces(screen).placeOf.get(id) : undefined;
    const entered =
      place !== undefined && this.#isUnderWay ? new EnteredField(screen, place, this.#goneTo) : undefined;
    const isOnTheWay = (this.isAhead || this.#isUnderWay) && this.#goneTo !== "anywhere";
    const elsewhere = entered?.next ?? (isOnTheWay ? "unclear" : "anywhere");
    this.#goneTo =
      row === undefined ? elsewhere : { table: id, row, cursor: this.#tables.views.get(id)?.cursor.row };
    const isDialog = type === "dismiss" && elementOf(screen, id, "dialog") !== undefined;
    if (isDialog) this.#close(id, Number.POSITIVE_INFINITY);
    const paste = action.type === "paste" ? this.#pastes.add(id, action.lines) : undefined;
    this.#step(entered !== undefined, () => {
      const field = entered?.arrived(this.#view.screen);
      const n = this.#sayStep(
        field === undefined
          ? { ...action, seen: screen.version }
          : { type: "submit", id: field, seen: this.#view.screen.version },
      );
      if (type === "press" || type === "open" || type === "submit") this.#pressed = n;
      if (paste !== undefined) paste.n = n;
      if (isDialog && this.#closed.has(id)) this.#close(id, n);
    });
    this.#changed();
  }

  /** The user moved the cursor of a table to a place. */
  cursorTo(table: string, at: number): void {
    const moved = this.#tables.moveTo(this.#view.screen, table, at);
    if (moved === undefined) return;
    const { row } = moved;
    this.#before.isOver();
    this.#goneTo = row === undefined ? undefined : { table, row, cursor: row };
    this.#view = { ...this.#view, tables: this.#tables.views };
    this.#moved(table, row);
    this.#changed();
  }

  /** The rows of a table that are in view now, from `first` up to `end`. */
  showRows(table: string, first: number, end: number): void {
    this.#tables.show(this.#view.screen, table, first, end);
  }

  fold(section: string, isFolded: boolean): void {
    this.#view = { ...this.#view, folded: new Map(this.#view.folded).set(section, isFolded) };
    this.#onChange();
  }

  /** Draws the texts as they are now. */
  #changed(): void {
    const drafts = this.#ahead.over(this.#texts.drafts, this.#view.screen);
    if (drafts !== this.#view.drafts) this.#view = { ...this.#view, drafts };
    this.#onChange();
  }

  #type(at: string | ScreenCellPlace, value: DraftValue): void {
    const { screen } = this.#view;
    const element = screen.elements.get(typeof at === "string" ? at : at.table);
    if (element === undefined) return;
    const typed: TypedElsewhere = { at, value, element, seen: screen.version };
    if (this.isAhead) this.#ahead.add({ kind: "text", ...typed });
    else this.#typeNow(typed);
  }

  #typeNow({ at, value, seen }: TypedElsewhere): void {
    const { screen } = this.#view;
    if (typeof at === "string") this.#texts.typeInField(screen, at, value, { seen });
    else this.#texts.typeInCell(screen, at, String(value), seen);
  }

  /** The cursor of a table went to a row: the plugin hears of it. */
  #moved(table: string, row: string | undefined): void {
    this.#step(false, () => this.#tables.tellMove(this.#view.screen, table, row));
  }

  /** Does it now, or once its turn has come. */
  #step(waits: boolean, run: () => void): void {
    if (waits || this.isAhead) this.#ahead.add({ kind: "step", waits, run });
    else run();
  }

  #sayStep(message: Unnumbered): number {
    this.#texts.sendHeld();
    this.#steppedAt = this.#say(message);
    return this.#steppedAt;
  }

  /** Whether the plugin still has to answer a step of the user, so the details may be of another record soon. */
  get #isUnderWay(): boolean {
    return this.#steppedAt > this.#answers || this.#tables.isMoving(this.#answers);
  }

  /** Does what waited, as far as its turn has come. */
  #goOn(): void {
    for (;;) {
      const next = this.#ahead.next(!this.#isUnderWay);
      if (next === undefined) return;
      this.#doNow(next);
    }
  }

  #doNow(next: Ahead): void {
    if (next.kind === "step") next.run();
    else if (next.kind === "text") {
      if (isThereStill(next, this.#view.screen)) this.#typeNow(next);
      else this.#note({ kind: "notStored", label: labelOf(next.element), text: String(next.value) });
    } else {
      const { screen } = this.#view;
      const found = placeOfTyped(next, screen, this.#texts.drafts);
      if (found !== undefined) {
        this.#cameAlong.add(found.id, next, shownIn(screen, this.#texts.drafts, found.id));
        this.#texts.typeInField(screen, found.id, found.draft.value, found.draft);
      } else if (textOf(next) !== "")
        this.#note({ kind: "notStored", label: next.label, text: textOf(next) });
    }
  }

  #close(dialog: string, n: number): void {
    this.#closed = new Map(this.#closed).set(dialog, n);
    this.#view = { ...this.#view, screen: withoutClosed(this.#described, this.#closed) };
  }

  #note(news: ScreenNews): number {
    this.#notices += 1;
    this.#view = { ...this.#view, notices: withNews(this.#view.notices, this.#notices, news) };
    return this.#notices;
  }

  #drop(n: number): void {
    this.#view = { ...this.#view, notices: this.#view.notices.filter((notice) => notice.n !== n) };
  }
}
