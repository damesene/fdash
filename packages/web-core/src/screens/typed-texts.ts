import { SCREEN_LIMITS } from "@fdash-app/contracts";
import { elementOf, labelOf, type ScreenDescription } from "./description.ts";
import {
  cellKey,
  type Draft,
  type DraftProblem,
  type DraftValue,
  type ScreenCellPlace,
  textProblem,
} from "./drafts.ts";
import { detailsPlaces, isSameField } from "./field-places.ts";
import { Latest } from "./latest.ts";
import type { ScreenNews } from "./notices.ts";
import type { Unnumbered } from "./outbox.ts";
import { knownRow } from "./table-view.ts";
import type { Unstored } from "./unstored.ts";

/**
 * The texts the user typed, until the plugin has answered them (docs/architecture/described-screens-notation.md "Who owns a typed
 * text"): one of a field is on the way at a time, and the newest is kept back meanwhile.
 */
export class TypedTexts {
  readonly #say: (message: Unnumbered) => number;
  readonly #tell: (news: ScreenNews) => void;
  /** `seen`: the drawing it was typed into, as the plugin takes it only for what stood there then. */
  readonly #changes = new Latest<{ readonly draft: Draft; readonly seen: number }>();
  readonly #returned = new Set<string>();
  #drafts: ReadonlyMap<string, Draft> = new Map();

  constructor(say: (message: Unnumbered) => number, tell: (news: ScreenNews) => void) {
    this.#say = say;
    this.#tell = tell;
  }

  /** What stands in fields and cells instead of the plugin's value. */
  get drafts(): ReadonlyMap<string, Draft> {
    return this.#drafts;
  }

  /** Something waits for an answer. */
  get isBusy(): boolean {
    return this.#changes.isBusy;
  }

  typeInField(
    screen: ScreenDescription,
    id: string,
    value: DraftValue,
    { caret, seen = screen.version }: { readonly caret?: number | undefined; readonly seen?: number } = {},
  ): void {
    const element = screen.elements.get(id);
    if (element === undefined) return;
    const isText = element.type === "textField" && typeof value === "string";
    const problem = isText ? textProblem(element, value, SCREEN_LIMITS.text) : undefined;
    this.#type(id, { value, ...withProblem(problem), ...(caret === undefined ? {} : { caret }) }, seen);
  }

  typeInCell(screen: ScreenDescription, cell: ScreenCellPlace, value: string, seen = screen.version): void {
    const columns = elementOf(screen, cell.table, "table")?.columns;
    const column = columns?.find(({ key }) => key === cell.column);
    const problem = column === undefined ? undefined : textProblem(column, value, SCREEN_LIMITS.label);
    this.#type(cellKey(cell), { cell, value, ...withProblem(problem) }, seen);
  }

  /** What was kept back goes now, before something that builds on it. */
  sendHeld(): void {
    for (const [key, change] of this.#changes.flush()) this.#send(key, change);
  }

  /** The plugin has answered all messages up to `answers` and describes `screen`. */
  answered(answers: number, before: ScreenDescription, screen: ScreenDescription): void {
    const drafts = new Map(this.#drafts);
    const forget = (key: string) => {
      drafts.delete(key);
      this.#returned.delete(key);
      this.#changes.forget(key);
    };
    // First what has no place any more, or the text would go to what stands there now.
    for (const [key, draft] of this.#drafts) {
      if (placeNow(key, draft, before, screen).isThere) continue;
      this.#tellLost(key, draft, before);
      forget(key);
    }
    for (const [key, change] of this.#changes.answered(answers)) this.#send(key, change);
    for (const [key, draft] of drafts)
      if (
        !this.#changes.isWaiting(key) &&
        draft.problem === undefined &&
        !placeNow(key, draft, before, screen).isRefused
      )
        forget(key);
    if (drafts.size !== this.#drafts.size) this.#drafts = drafts;
  }

  /** What a new session has to put back or to tell, when this one has ended. */
  unstored({ elements }: ScreenDescription): readonly Unstored[] {
    return [...this.#drafts].map(([key, draft]) => {
      const id = draft.cell?.table ?? key;
      const element = elements.get(id);
      const mayReturn = !this.#returned.has(key);
      return {
        id,
        type: element?.type ?? "",
        label: labelOf(element),
        draft,
        mayReturn,
        isWaiting: this.#changes.isWaiting(key),
      };
    });
  }

  /** Puts a text of the session before into its field. Answers whether it has a place, or is there already. */
  putBack(screen: ScreenDescription, { id, type, label, draft }: Unstored): boolean {
    const { cell, value } = draft;
    const element = screen.elements.get(id);
    if (element?.type !== type || labelOf(element) !== label) return false;
    if (this.#drafts.has(cell === undefined ? id : cellKey(cell))) return false;
    if (cell !== undefined) {
      if (knownRow(screen, cell.table, cell.row) === undefined) return false;
      this.#returned.add(cellKey(cell));
      this.typeInCell(screen, cell, String(value));
      return true;
    }
    if ("disabled" in element && element.disabled === true) return false;
    if ("value" in element && element.value === value) return true;
    this.#returned.add(id);
    this.typeInField(screen, id, value);
    return true;
  }

  #type(key: string, draft: Draft, seen: number): void {
    this.#drafts = new Map(this.#drafts).set(key, draft);
    if (draft.problem === undefined && this.#changes.offer(key, { draft, seen }))
      this.#send(key, { draft, seen });
  }

  #send(
    key: string,
    { draft: { cell, value }, seen }: { readonly draft: Draft; readonly seen: number },
  ): void {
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

  /** What was typed into something that is gone and the plugin never heard of: it was held back, was no number or too long. */
  #tellLost(key: string, { cell, value, problem }: Draft, before: ScreenDescription): void {
    const id = cell?.table ?? key;
    const isOfRecord = detailsPlaces(before).placeOf.has(id);
    if (!this.#changes.isHeld(key) && (problem === undefined || !isOfRecord)) return;
    const label = labelOf(before.elements.get(id));
    this.#tell({ kind: "notStored", label, text: String(value), problem });
  }
}

const withProblem = (problem: DraftProblem | undefined) => (problem === undefined ? {} : { problem });

/** Whether the field or cell of a draft is still the same one, and whether its last text was refused. */
function placeNow(
  key: string,
  { cell: place }: Draft,
  before: ScreenDescription,
  screen: ScreenDescription,
): { readonly isThere: boolean; readonly isRefused: boolean } {
  if (place === undefined) {
    const field = screen.elements.get(key);
    const isThere = isSameField(field, before.elements.get(key));
    return { isThere, isRefused: field !== undefined && "refused" in field && field.refused === true };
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
