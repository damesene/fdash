import type { Choice, MenuItem } from "@fdash-app/ui-kit";
import { type TabSetRow, tabSetRows } from "@fdash-app/web-core";
import { type CommandItem, commandChoiceAction, commandItem } from "../command-items.ts";
import type { TabSetsState } from "./tab-sets-state.ts";

/** A saved set's row with the menu item drawing it. */
interface RowItem {
  readonly row: TabSetRow;
  readonly item: MenuItem & { readonly action: CommandItem };
}

/**
 * The saved sets' rows (web-core `tabSetRows`) as menu items: the set's name runs `tabSet.open`,
 * the trailing button "Add <name> to tabs" `tabSet.add`, each enabled as its command says.
 */
function rowItems(runtime: TabSetsState): readonly RowItem[] {
  const { t } = runtime.host;
  return tabSetRows(runtime.sets).map((row) => {
    const extra = { targetItem: row.id };
    return {
      row,
      item: {
        ...commandItem(runtime.host, row.commandId, { id: row.id, label: row.name, extra }),
        action: commandItem(runtime.host, row.action.commandId, {
          label: t(row.action.labelKey, { name: row.name }),
          extra,
        }),
      },
    };
  });
}

/** The items of the menu "Tab sets…"; the app runs a chosen one by id with the set's id as `targetItem`. */
export function tabSetMenuItems(runtime: TabSetsState): readonly MenuItem[] {
  return rowItems(runtime).map(({ item }) => item);
}

/** The same rows as choices of the places view; `done` closes the view before either command runs. */
export function tabSetChoices(runtime: TabSetsState, done: () => void): readonly Choice[] {
  return rowItems(runtime).map(({ row, item }) => ({
    id: row.id,
    label: item.label,
    onSelect: () => {
      done();
      runtime.host.run(row.commandId, { targetItem: row.id });
    },
    actions: [
      commandChoiceAction(runtime.host, row.action.commandId, {
        label: item.action.label,
        extra: { targetItem: row.id },
        before: done,
      }),
    ],
  }));
}
