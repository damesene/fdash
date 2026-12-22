/**
 * The rows of the saved tab sets (owner decision 2026-12-22), the same in the menu "Tab sets…"
 * opens and in the places view: the set's name opens it (`tabSet.open`), a trailing button adds
 * its tabs (`tabSet.add`). What a row holds is decided here; the app draws it and runs the
 * commands by id with the set's id as `targetItem`.
 */
import type { StoredTabSet } from "./tab-set-commands.ts";

/** A button at the end of a set's row: its command and the i18next key of its name (`{{name}}`). */
export interface TabSetRowAction {
  readonly commandId: string;
  readonly labelKey: string;
}

/** One saved set's row: its id (the run target), its name, what a press on it runs and its button. */
export interface TabSetRow {
  readonly id: string;
  readonly name: string;
  readonly commandId: string;
  readonly action: TabSetRowAction;
}

/** The trailing button of every set's row: "Add <name> to tabs". */
export const TAB_SET_ROW_ACTION: TabSetRowAction = { commandId: "tabSet.add", labelKey: "tabSets.add" };

/** The rows of the saved sets, in the order given (the app sorts them by name). */
export function tabSetRows(sets: readonly StoredTabSet[]): readonly TabSetRow[] {
  return sets.map((set) => ({
    id: set.id,
    name: set.value.name,
    commandId: "tabSet.open",
    action: TAB_SET_ROW_ACTION,
  }));
}
