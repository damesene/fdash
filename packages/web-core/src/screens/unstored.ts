import type { Draft, DraftValue } from "./drafts.ts";
import type { TextEdit } from "./typed-ahead.ts";

/** The row a step went to. */
export interface RowGoneTo {
  readonly table: string;
  readonly row: string;
  /** The row under the cursor: this one after a move, or where it stood while another one was chosen. */
  readonly cursor: string | undefined;
}

/**
 * Where the last step of the user leads: to a row, or to one that is not known yet (`undefined`). A press and the like may lead
 * `anywhere`, so what is typed next is for the record that shows, if that stays. Pressed on the way to a row it is `unclear` for
 * which record.
 */
export type GoneTo = RowGoneTo | Entered | "anywhere" | "unclear" | undefined;

/** Enter in a field of the details: what is typed next is for the record that it was for, if that stays. */
export interface Entered {
  /** Known once the plugin hears of it; `undefined` before, and when that record did not come. */
  record?: string | undefined;
}

export const isRowGoneTo = (goneTo: GoneTo): goneTo is RowGoneTo =>
  typeof goneTo === "object" && "table" in goneTo;

/** What was typed into a field of the details before they showed the record it is for. */
export interface TypedAhead {
  /** The field whatever the record (`detailsPlaces`). */
  readonly place: string;
  readonly label: string;
  /** What was done to the text, or the chosen value of another field. */
  readonly typed: readonly TextEdit[] | { readonly value: DraftValue };
  /** The text that stood there before, for telling that all of it was undone. */
  readonly began?: string | undefined;
  /** The record that the details showed then. */
  readonly record: string | undefined;
  readonly goneTo: GoneTo;
}

/** What the user typed and the plugin did not answer before its session ended. */
export interface Unstored {
  /** The field, or the table of the cell. */
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly draft: Draft;
  /** It may go back into its field. Not when it was there before: perhaps it is what ended the session. */
  readonly mayReturn: boolean;
  /** The plugin has not answered it; otherwise it was refused, and stands in its field with the reason. */
  readonly isWaiting: boolean;
  /** It waits for a record, so its place is not an id. */
  readonly ahead?: TypedAhead;
}
