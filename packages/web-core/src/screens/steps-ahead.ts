import type { ScreenElement } from "@fdash-app/contracts";
import { elementOf, labelOf, type ScreenDescription } from "./description.ts";
import { cellKey, type Draft, type DraftValue, type ScreenCellPlace } from "./drafts.ts";
import { detailsPlaces, isSameField } from "./field-places.ts";
import { knownRow } from "./table-view.ts";
import { redone } from "./typed-ahead.ts";
import type { RowGoneTo, TypedAhead, Unstored } from "./unstored.ts";

/** What was typed into a field outside the details, or a cell, while its turn had not come. */
export interface TypedElsewhere {
  readonly at: string | ScreenCellPlace;
  readonly value: DraftValue;
  /** The drawing it was typed into, and the field or the table that stood there. */
  readonly seen: number;
  readonly element: ScreenElement;
}

/** What waits, in the order the user did it. */
export type Ahead =
  | ({ readonly kind: "typed" } & TypedAhead)
  /** Typed where it belongs to no record; only its turn has not come. */
  | ({ readonly kind: "text" } & TypedElsewhere)
  /** `waits`: it is meant for the record too. */
  | { readonly kind: "step"; readonly waits: boolean; readonly run: () => void };

/**
 * The line of what the user did after a step whose record is not here yet. It begins with something that is for that record; all
 * that comes later stands behind it, so the plugin hears of everything in the order it was done.
 */
export class StepsAhead {
  #line: readonly Ahead[] = [];

  get isEmpty(): boolean {
    return this.#line.length === 0;
  }

  get line(): readonly Ahead[] {
    return this.#line;
  }

  add(next: Ahead): void {
    for (let at = this.#line.length - 1; at >= 0; at -= 1) {
      const one = this.#line[at];
      // What was typed into several fields by turns is one text of each.
      if (one === undefined || one.kind === "step") break;
      const joined = joinedTo(one, next);
      if (joined === undefined) {
        if (placeIn(one) === placeIn(next)) break;
        continue;
      }
      this.#line = [...this.#line.slice(0, at), joined, ...this.#line.slice(at + 1)];
      return;
    }
    this.#line = [...this.#line, next];
  }

  /** The next one whose turn has come; `isHere`: the plugin has answered the last step. */
  next(isHere: boolean): Ahead | undefined {
    const [first, ...others] = this.#line;
    if (first === undefined || (!isHere && isForRecord(first))) return undefined;
    this.#line = others;
    return first;
  }

  /** The texts that wait, for a session that goes on after this one. */
  unstored(): readonly Unstored[] {
    return this.#line.flatMap((one): readonly Unstored[] => {
      if (one.kind === "step") return [];
      if (one.kind === "typed") {
        const text = textOf(one);
        const draft = { value: text };
        return text === ""
          ? []
          : [{ id: "", type: "", label: one.label, draft, mayReturn: true, isWaiting: true, ahead: one }];
      }
      const { at, value, element } = one;
      const [id, draft] = typeof at === "string" ? [at, { value }] : [at.table, { value, cell: at }];
      return [{ id, type: element.type, label: labelOf(element), draft, mayReturn: true, isWaiting: true }];
    });
  }

  /** The texts in fields and cells, with those that wait done to what stands there now. */
  over(drafts: ReadonlyMap<string, Draft>, screen: ScreenDescription): ReadonlyMap<string, Draft> {
    if (this.#line.every(({ kind }) => kind === "step")) return drafts;
    const shown = new Map(drafts);
    for (const one of this.#line) {
      if (one.kind === "text") {
        if (!isThereStill(one, screen)) continue;
        const { at, value } = one;
        if (typeof at === "string") shown.set(at, { value });
        else shown.set(cellKey(at), { cell: at, value });
      } else if (one.kind === "typed") {
        const id = detailsPlaces(screen).idAt.get(one.place);
        if (id !== undefined) shown.set(id, valueAt(one, screen, shown, id));
      }
    }
    return shown;
  }
}

const isForRecord = (one: Ahead) => one.kind === "typed" || (one.kind === "step" && one.waits);

const placeIn = (one: Ahead) =>
  one.kind === "step" ? undefined : JSON.stringify(one.kind === "text" ? one.at : [one.place]);

/** Letters that follow each other in one field are one text. */
function joinedTo(last: Ahead, next: Ahead): Ahead | undefined {
  if (last.kind === "text" && next.kind === "text")
    return placeIn(last) === placeIn(next) && isSameField(next.element, last.element) ? next : undefined;
  if (last.kind !== "typed" || next.kind !== "typed" || last.place !== next.place) return undefined;
  if (last.record !== next.record || JSON.stringify(last.goneTo) !== JSON.stringify(next.goneTo))
    return undefined;
  if ("value" in last.typed || "value" in next.typed) return next;
  return { ...next, typed: [...last.typed, ...next.typed] };
}

/** Whether the field, or the table of the cell, is the one that was typed into. */
export function isThereStill({ at, element }: TypedElsewhere, { elements }: ScreenDescription): boolean {
  return isSameField(elements.get(typeof at === "string" ? at : at.table), element);
}

/** What the field shows once `typed` was done to it. */
function valueAt(
  { typed }: TypedAhead,
  screen: ScreenDescription,
  drafts: ReadonlyMap<string, Draft>,
  id: string,
): Draft {
  if ("value" in typed) return { value: typed.value };
  const { text, caret } = redone(typed, String(shownIn(screen, drafts, id) ?? ""));
  return { value: text, caret };
}

/** What stands in a field: what was typed there, else the plugin's value. */
export function shownIn(
  { elements }: ScreenDescription,
  drafts: ReadonlyMap<string, Draft>,
  id: string,
): DraftValue | undefined {
  const element = elements.get(id);
  return drafts.get(id)?.value ?? (element !== undefined && "value" in element ? element.value : undefined);
}

/** The text of its own that was typed, for telling that it is lost; empty when letters were only taken away. */
export const textOf = ({ typed }: TypedAhead): string =>
  "value" in typed ? String(typed.value) : redone(typed, "").text;

/** Where something typed ahead belongs, now that the plugin has answered the step; `undefined`: the record or the field is gone. */
export function placeOfTyped(
  one: TypedAhead,
  screen: ScreenDescription,
  drafts: ReadonlyMap<string, Draft>,
): { readonly id: string; readonly draft: Draft } | undefined {
  const id = detailsPlaces(screen).idAt.get(one.place);
  const element = id === undefined ? undefined : screen.elements.get(id);
  if (id === undefined || element === undefined || !isForThese(one, screen)) return undefined;
  if ("disabled" in element && element.disabled === true) return undefined;
  const draft = valueAt(one, screen, drafts, id);
  const isChoice = element.type === "select" && !element.options.some(({ key }) => key === draft.value);
  return isChoice ? undefined : { id, draft };
}

/** Whether the details are those of the record that was typed for. */
function isForThese({ goneTo, place, record }: TypedAhead, screen: ScreenDescription): boolean {
  // Nobody can have meant to type for the record that a press leads to by itself.
  if (goneTo === "unclear") return false;
  if (goneTo === "anywhere") return record === detailsPlaces(screen).recordOf.get(place);
  return goneTo === undefined || isAt(goneTo, screen);
}

/** Whether the row the user went to is there, and the plugin went along. */
function isAt(goneTo: RowGoneTo, screen: ScreenDescription): boolean {
  const table = elementOf(screen, goneTo.table, "table");
  if (table === undefined) return true;
  const { row, cursor } = goneTo;
  // Elsewhere the details may be of a row that nobody went to.
  if (table.cursor !== undefined && cursor !== undefined && table.cursor.row !== cursor) return false;
  return [row, cursor ?? row].every((key) => knownRow(screen, goneTo.table, key) !== undefined);
}
