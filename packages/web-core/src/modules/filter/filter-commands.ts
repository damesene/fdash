/**
 * The filter's commands (owner decision 2026-12-21): Filter opens the active tab's filter input
 * (the phone's action bar, or a key the user binds), Close filter closes it (its X, and
 * Escape in the input or the list). They act through the app's half of the module (`FilterControls`), which holds the
 * filters and the input.
 */
import type { BrowseCommand, BrowseContext } from "../../commands/browse-context.ts";
import { activeTab, findTab, folderData } from "../../workspace/workspace-state.ts";

/** What the filter's commands need from the app. */
export interface FilterControls {
  /** Opens the filter of a tab (keeping its query) and puts the focus in its input. */
  readonly open: (tabId: string) => void;
  /** Closes the filter of a tab and returns the focus to its list. */
  readonly close: (tabId: string) => void;
  readonly isOpen: (tabId: string) => boolean;
}

const tabIdOf = (context: BrowseContext) => context.targetTabId ?? activeTab(context.workspace).id;

/** The commands, bound to the app's controls; the app registers them while the module is on. */
export function filterCommands(controls: FilterControls): readonly BrowseCommand[] {
  return [
    {
      id: "filter.open",
      titleKey: "commands.filter.open",
      icon: "filter",
      // Only a listing can be filtered.
      isEnabled: (context) => {
        const tab = findTab(context.workspace, tabIdOf(context));
        return tab !== undefined && folderData(tab) !== undefined;
      },
      run: (context) => controls.open(tabIdOf(context)),
    },
    {
      id: "filter.close",
      titleKey: "commands.filter.close",
      icon: "dismiss",
      isEnabled: (context) => controls.isOpen(tabIdOf(context)),
      run: (context) => controls.close(tabIdOf(context)),
    },
  ];
}
