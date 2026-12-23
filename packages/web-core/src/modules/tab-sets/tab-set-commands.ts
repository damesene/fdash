/**
 * The tab sets module's commands (brief 11.5, M4 plan; owner decision 2026-12-22): save the open
 * tabs as a set (the tab menu; the app asks for its name), "Tab sets…" (the tab menu: the menu of
 * the saved sets), open a saved set in place of the unlocked tabs, add a set's tabs to the open
 * ones, and undo the last opening. Opening and adding name the set by its id as `targetItem`.
 */
import type { TabSetDto } from "@fdash-app/contracts";
import type { BrowseCommand } from "../../commands/browse-context.ts";
import { folderOf, type PanelIndex, type PanelState } from "../../workspace/workspace-state.ts";
import { addTabSet, openTabSet, type TabSetContent, tabSetOf } from "./tab-set-content.ts";

/** A saved set with its id, as last read. */
export interface StoredTabSet {
  readonly id: string;
  readonly value: TabSetDto;
}

/** The tabs of both panels as they were before a set opened (what Undo restores). */
export interface TabsBefore {
  readonly panels: readonly [PanelState, PanelState];
  readonly activePanel: PanelIndex;
}

/** What the commands need from the app's half of the module. */
export interface TabSetControls {
  readonly sets: () => readonly StoredTabSet[];
  /** Asks for a name and saves `content` under it. */
  readonly save: (content: TabSetContent) => void;
  /** Opens the menu of the saved sets. */
  readonly openMenu: () => void;
  /** A set replaced the tabs: tell the user and offer `tabSet.undo`. */
  readonly opened: (set: StoredTabSet) => void;
  /** A set's tabs were added: `count` new tabs (0 when its folders were all open already). */
  readonly added: (set: StoredTabSet, count: number) => void;
  /** The tabs were restored by `tabSet.undo`. */
  readonly restored: () => void;
}

/** The module's commands, built for its controls (`commands` of `TAB_SETS_MODULE`). */
export function tabSetCommands(controls: TabSetControls): readonly BrowseCommand[] {
  const target = (id: string | undefined) => controls.sets().find((set) => set.id === id);
  // The tabs before the last set opened; Undo puts them back once.
  let before: TabsBefore | null = null;
  return [
    {
      id: "tabSet.save",
      titleKey: "commands.tabSet.save",
      shortcutGroup: "tabs",
      icon: "saveTabSet",
      isEnabled: ({ workspace }) =>
        workspace.panels.some((panel) => panel.tabs.some((tab) => folderOf(tab) !== null)),
      run: ({ workspace }) => controls.save(tabSetOf(workspace)),
    },
    {
      id: "tabSet.choose",
      titleKey: "commands.tabSet.choose",
      shortcutGroup: "tabs",
      icon: "openTabSet",
      isEnabled: () => controls.sets().length > 0,
      run: () => controls.openMenu(),
    },
    {
      id: "tabSet.open",
      titleKey: "commands.tabSet.open",
      shortcutGroup: "tabs",
      icon: "openTabSet",
      isEnabled: (context) => target(context.targetItem) !== undefined,
      run: (context) => {
        const set = target(context.targetItem);
        if (set === undefined) return;
        const { panels, activePanel } = context.workspace;
        before = { panels, activePanel };
        context.dispatch(openTabSet(set.value, context.newTabId, context.tabDefaults));
        controls.opened(set);
      },
    },
    {
      id: "tabSet.add",
      titleKey: "commands.tabSet.add",
      shortcutGroup: "tabs",
      icon: "newTab",
      isEnabled: (context) => target(context.targetItem) !== undefined,
      run: (context) => {
        const set = target(context.targetItem);
        if (set === undefined) return;
        const actions = addTabSet(context.workspace, set.value, context.newTabId, context.tabDefaults);
        for (const action of actions) context.dispatch(action);
        controls.added(set, actions.length);
      },
    },
    {
      id: "tabSet.undo",
      titleKey: "commands.tabSet.undo",
      shortcutGroup: "tabs",
      icon: "back",
      isEnabled: () => before !== null,
      run: ({ dispatch }) => {
        if (before === null) return;
        dispatch({ type: "restoreTabs", ...before });
        before = null;
        controls.restored();
      },
    },
  ];
}
