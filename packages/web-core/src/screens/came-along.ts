import type { DraftValue } from "./drafts.ts";
import { editsUntil, redone, type TextEdit, type TypedAt } from "./typed-ahead.ts";
import type { TypedAhead } from "./unstored.ts";

/** A text that was typed over the one of the record before, and is done to this one's. */
interface Came {
  readonly typed: readonly TextEdit[];
  /** What stood in the field where it was typed, before each edit. */
  readonly stood: readonly string[];
  /** What stood in the field where it belongs. */
  readonly own: string;
}

/**
 * The texts that came along to the record they were typed for. The browser's undo still knows the field as it was when they were
 * typed, so it brings back the text of the record before: here that becomes the text of this one.
 */
export class CameAlong {
  readonly #fields = new Map<string, Came>();

  /** `id`: the field where the text belongs; `own`: what stands there. */
  add(id: string, { typed, stood }: TypedAhead, own: DraftValue | undefined): void {
    if ("value" in typed || stood === undefined) return;
    const text = String(own ?? "");
    const last = this.#fields.get(id);
    // The details may have shown several records on the way, and what was typed over each goes on with the one before.
    const goesOn = last !== undefined && redone(last.typed, last.own).text === text;
    const came = { typed, stood, own: text };
    this.#fields.set(
      id,
      goesOn ? { typed: [...last.typed, ...typed], stood: [...last.stood, ...stood], own: last.own } : came,
    );
  }

  /** What the user means by a change to `value`, when an undo led to it. */
  meant(id: string, value: DraftValue, at: TypedAt | undefined): readonly [DraftValue, TypedAt | undefined] {
    const came = at?.isUndo === true ? this.#fields.get(id) : undefined;
    const left = came === undefined ? undefined : editsUntil(came.typed, came.stood, String(value));
    return came === undefined || left === undefined ? [value, at] : [redone(left, came.own).text, undefined];
  }

  /** Forgets the fields that are not there any more. */
  keepOnly(elements: ReadonlyMap<string, unknown>): void {
    for (const id of this.#fields.keys()) if (!elements.has(id)) this.#fields.delete(id);
  }
}
