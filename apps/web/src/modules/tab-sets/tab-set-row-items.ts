import { type Choice, Glyph, type MenuItem } from "@fdash-app/ui-kit";
import { type TabSetRow, tabSetRows } from "@fdash-app/web-core";
import { createElement } from "react";
import type { TabSetsState } from "./tab-sets-state.ts";

/** A saved set's row with the menu item drawing it. */
interface RowItem {
  readonly row: TabSetRow;
  readonly item: MenuItem & { readonly action: NonNullable<MenuItem["action"]> };
}

/**
 * The saved sets' rows (web-core `tabSetRows`) as menu items: the set's name runs `tabSet.open`,
 * the trailing button "Add <name> to tabs" `tabSet.add`, each enabled as its command says.
 */
function rowItems(runtime: TabSetsState): readonly RowItem[] {
  const { t, commandState } = runtime.host;
  return tabSetRows(runtime.sets).map((row) => {
    const target = { targetItem: row.id };
    const open = commandState(row.commandId, target);
    const add = commandState(row.action.commandId, target);
    return {
      row,
      item: {
        id: row.id,
        label: row.name,
        icon: open.icon,
        disabled: !open.enabled,
        action: {
          id: row.action.commandId,
          label: t(row.action.labelKey, { name: row.name }),
          icon: add.icon,
          disabled: !add.enabled,
        },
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
  const runOn = (commandId: string, id: string) => {
    done();
    runtime.host.run(commandId, { targetItem: id });
  };
  return rowItems(runtime).map(({ row, item }) => ({
    id: row.id,
    label: item.label,
    onSelect: () => runOn(row.commandId, row.id),
    actions: [
      {
        id: item.action.id,
        label: item.action.label,
        icon: createElement(Glyph, { source: item.action.icon }),
        ...(item.action.disabled === true ? { disabled: true } : {}),
        onSelect: () => runOn(row.action.commandId, row.id),
      },
    ],
  }));
}
