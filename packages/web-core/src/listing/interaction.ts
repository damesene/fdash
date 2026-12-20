/**
 * Pointer and typing behaviour of a file list, as pure functions (brief 11.1: decided in web-core,
 * tested without React). The app turns their results into workspace actions.
 */

import type { EntryNameDto, TabState, WorkspaceAction } from "../workspace/workspace-state.ts";
import { cursorRow, indexOfName, quickSearch, type Row, rangeNames } from "./listing-view.ts";

/** A quick search in progress: the letters typed so far. */
export interface QuickSearchState {
  readonly query: string;
}

/**
 * One more typed character: the query grows and the cursor moves to the next match. A new search
 * starts after the cursor (typing `b` twice walks through names starting with b only when the
 * search was ended in between); a longer query may stay on the current row.
 */
export function typeInQuickSearch(
  state: QuickSearchState | null,
  text: string,
  rows: readonly Row[],
  cursor: EntryNameDto | null,
  collator: Intl.Collator,
): { readonly state: QuickSearchState; readonly cursor: EntryNameDto | null } {
  const query = (state?.query ?? "") + text;
  const at = indexOfName(rows, cursor);
  const from = state === null ? at + 1 : Math.max(0, at);
  return { state: { query }, cursor: quickSearch(rows, query, from, collator) };
}

/**
 * A click on row `index`: the cursor goes there; a plain click selects that row only, Ctrl (or Cmd)
 * toggles it, Shift selects the range from the cursor (the first row when there is none yet). The
 * roots overview has no selection.
 */
export function clickRow(
  tab: TabState,
  rows: readonly Row[],
  index: number,
  modifiers: { readonly toggle: boolean; readonly range: boolean },
): readonly WorkspaceAction[] {
  const row = rows[index];
  if (row === undefined) return [];
  const cursor: WorkspaceAction = { type: "setCursor", name: row.name };
  if (tab.location === null) return [cursor];
  if (modifiers.range) {
    const anchor = cursorRow(rows, tab.cursor)?.name ?? row.name;
    return [{ type: "select", names: rangeNames(rows, anchor, row.name), mode: "replace" }, cursor];
  }
  return [{ type: "select", names: [row.name], mode: modifiers.toggle ? "toggle" : "replace" }, cursor];
}
