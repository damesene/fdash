import { Menu } from "@fdash-app/ui-kit";
import { tabSetRows } from "@fdash-app/web-core";
import { tabSetMenuItems } from "./tab-set-row-items.ts";
import type { TabSetsState } from "./tab-sets-state.ts";

/**
 * The menu of the saved tab sets ("Tab sets…" in the tab menu, owner decision 2026-12-22): a press
 * on a set opens it in place of the unlocked tabs, its row's "+" adds its tabs. A popup at the
 * focused element on fine input, a bottom sheet on coarse input (ui-kit `Menu`).
 */
export function TabSetsMenu({ runtime }: { readonly runtime: TabSetsState }) {
  const { t, run } = runtime.host;
  return (
    <Menu
      label={t("tabSets.menu")}
      items={tabSetMenuItems(runtime)}
      onSelect={(id) => {
        const row = tabSetRows(runtime.sets).find((candidate) => candidate.id === id);
        if (row !== undefined) run(row.commandId, { targetItem: id });
      }}
      onAction={(actionId, id) => run(actionId, { targetItem: id })}
      onClose={() => runtime.closeMenu()}
    />
  );
}
