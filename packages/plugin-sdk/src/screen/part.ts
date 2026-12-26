import type {
  ScreenElement,
  ScreenMessage,
  ScreenMessageType,
  ScreenRow,
  ScreenSort,
} from "@fdash-app/contracts";
import type { SortedRows } from "./sorted-rows.ts";

/**
 * What a handler may answer: nothing, or a promise, which fdash shows as work until it ends. Not any value, so that
 * `() => save`, which calls nothing, does not compile.
 */
// biome-ignore lint/suspicious/noConfusingVoidType: a handler that answers nothing is what most are
export type Handled = void | PromiseLike<unknown>;

/** Runs one of the author's handlers for a cell: what it throws stands there. */
export type AtCell = (row: string, column: string, handler: () => Handled) => void;

/** What an element does with a message about it. */
export type Listener<T extends ScreenMessageType = ScreenMessageType> = (
  message: Extract<ScreenMessage, { type: T }>,
  atCell: AtCell,
) => Handled;

/** Where the parts of a view put what they are, while it is described. */
export interface Describer {
  add(element: ScreenElement): void;
  /**
   * Describes the parts inside an element and answers their ids. `about`: what they are for, where the same parts stay for
   * another record; what was done to them for the one before does not count for it.
   */
  children(id: string, parts: Parts, about?: string): string[];
  /** A short name of what the details of a split are about; never the same for two. */
  nameOf(keys: string | number | readonly (string | number)[]): string;
  listen<T extends ScreenMessageType>(id: string, type: T, listener: Listener<T>): void;
  /** What the runtime knows of a button: its handler is at work, or failed. */
  pressState(label: string, id: string, row?: string, action?: string): PressState;
  /** The user closed a dialog, and what the author does then still works. */
  isClosing(id: string): boolean;
  /** Why the last text typed into a field or a cell did not count; forgotten once `value` is another one. */
  refusal(label: string, value: string, id: string, row?: string, column?: string): string | undefined;
  /** The rows of a table that the user interface wants. */
  window(id: string): { readonly from: number; readonly count: number };
  rows(table: string, from: number, rows: readonly ScreenRow[]): void;
  /** How the user sorted a table. */
  sort(id: string): ScreenSort | undefined;
  /** Keeps the order of a table's rows from drawing to drawing. */
  sorter(id: string): SortedRows;
}

export interface PressState {
  readonly busy?: true;
  readonly error?: string;
}

/** Stands between the id of a split and the key of its details in the ids of what is in them. */
export const DETAILS = ".details";

/** Not exported by the package: what a part is inside is no business of a plugin. */
export const describe = Symbol("describe");
/** Its `key` was made from its place by `ui.step`: the author did not name it. */
export const isPlaced = Symbol("isPlaced");

/** An element of a view, made by `ui`. */
export interface Part<Type extends string = string> {
  readonly type: Type;
  /** Which one it is among parts made from a list. */
  readonly key?: string;
  readonly [isPlaced]?: true;
  readonly [describe]: (id: string, to: Describer) => void;
}

/** So that `isOpen && ui.text("...")` can stand in a list; its place stays its own. */
export type Nothing = false | null | undefined | "" | 0;

/** What stands in a view or inside an element. A list in the list is one place, its parts are known by their `key`. */
export type Parts<P extends Part = Part> = readonly (P | Nothing | readonly (P | Nothing)[])[];

/** Options every part takes. */
export interface PartOptions {
  /**
   * Which one this is, so that it stays itself: in a list that changes, and when its label changes ("Move 267 films"). Without it an
   * element is known by its place and its label.
   */
  readonly key?: string | number | undefined;
}

/** The key of a row or a card as text. */
export const keyOf = (key: string | number) => String(key);

export const keyed = ({ key }: PartOptions) => (key === undefined ? {} : { key: String(key) });
