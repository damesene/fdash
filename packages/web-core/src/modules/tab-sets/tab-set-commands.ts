/**
 * The tab sets module's commands (brief 11.5, M4 plan): save the open tabs as a set (the tab menu;
 * the app asks for its name) and open a saved set in place of the open tabs (a button of the
 * places view, the set's id as `targetItem`).
 */
import type { TabSetDto } from "@fdash-app/contracts";
import type { BrowseCommand } from "../../commands/browse-context.ts";
import { openTabSet, type TabSetContent, tabSetOf } from "./tab-set-content.ts";

/** A saved set with its id, as last read. */
export interface StoredTabSet {
  readonly id: string;
  readonly value: TabSetDto;
}

/** What the commands need from the app's half of the module. */
export interface TabSetControls {
  readonly sets: () => readonly StoredTabSet[];
  /** Asks for a name and saves `content` under it. */
  readonly save: (content: TabSetContent) => void;
}

/** The module's commands, built for its controls (`commands` of `TAB_SETS_MODULE`). */
export function tabSetCommands(controls: TabSetControls): readonly BrowseCommand[] {
  const target = (id: string | undefined) => controls.sets().find((set) => set.id === id);
  return [
    {
      id: "tabSet.save",
      titleKey: "commands.tabSet.save",
      icon: "saveTabSet",
      isEnabled: ({ workspace }) =>
        workspace.panels.some((panel) => panel.tabs.some((tab) => tab.location !== null)),
      run: ({ workspace }) => controls.save(tabSetOf(workspace)),
    },
    {
      id: "tabSet.open",
      titleKey: "commands.tabSet.open",
      icon: "openTabSet",
      isEnabled: (context) => target(context.targetItem) !== undefined,
      run: (context) => {
        const set = target(context.targetItem);
        if (set !== undefined) context.dispatch(openTabSet(set.value, context.newTabId, context.tabDefaults));
      },
    },
  ];
}
