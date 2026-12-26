import { SCREEN_LIMITS, type ScreenMessage, type ScreenSort } from "@fdash-app/contracts";
import { SortedRows } from "./sorted-rows.ts";

/** The rows described before the user interface has said which ones it shows. */
const FIRST_ROWS = 60;

type MessageOf<T extends ScreenMessage["type"]> = Extract<ScreenMessage, { type: T }>;

/** What outlives the single drawing of tables: the rows in view, how the user sorted them, and their order. */
export class TableStates {
  readonly #windows = new Map<string, { readonly from: number; readonly count: number }>();
  readonly #sorts = new Map<string, ScreenSort>();
  readonly #sorters = new Map<string, SortedRows>();

  shown({ id, from, count }: MessageOf<"rows">): void {
    this.#windows.set(id, { from, count: Math.min(count, SCREEN_LIMITS.rowsAtOnce) });
  }

  sorted({ id, column, descending }: MessageOf<"sort">): void {
    this.#sorts.set(id, { column, descending });
  }

  readonly window = (id: string) => this.#windows.get(id) ?? { from: 0, count: FIRST_ROWS };

  readonly sort = (id: string) => this.#sorts.get(id);

  readonly sorter = (id: string) => {
    const sorter = this.#sorters.get(id) ?? new SortedRows();
    this.#sorters.set(id, sorter);
    return sorter;
  };

  /** A table that comes back begins at its top again. */
  keepOnly(ids: { has(id: string): boolean }): void {
    for (const known of [this.#windows, this.#sorts, this.#sorters])
      for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
  }
}
