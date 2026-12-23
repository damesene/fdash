/**
 * Commands of a panel's tab strip: new, close, previous and next, go to the n-th tab and lock. In
 * the single layout they walk the one strip holding both panels' tabs.
 */
import { stripNeighbour, stripTabIds } from "../workspace/single-layout.ts";
import {
  activeTab,
  canCloseTab,
  canOpenTab,
  findTab,
  folderOf,
  type TabState,
} from "../workspace/workspace-state.ts";
import type { BrowseCommand, BrowseContext } from "./browse-context.ts";
import { variant } from "./command-look.ts";
import { lastTabReplacement } from "./tab-place.ts";

/** Tab ids the tab commands walk: the active panel's, or the whole strip in the single layout. */
function tabsInReach({ workspace, layout }: BrowseContext): readonly string[] {
  return layout === "single"
    ? stripTabIds(workspace)
    : workspace.panels[workspace.activePanel].tabs.map((tab) => tab.id);
}

/** The tab a tab command acts on: `targetTabId`, else the active tab. */
function targetTab({ workspace, targetTabId }: BrowseContext): TabState | undefined {
  return targetTabId === undefined ? activeTab(workspace) : findTab(workspace, targetTabId);
}

export const TAB_STRIP_COMMANDS: readonly BrowseCommand[] = [
  {
    id: "tab.new",
    titleKey: "commands.tab.new",
    icon: "newTab",
    isEnabled: ({ workspace }) => canOpenTab(workspace, workspace.activePanel),
    run: ({ workspace, dispatch, newTabId, tabDefaults }) => {
      const tab = activeTab(workspace);
      dispatch({
        type: "openTab",
        panel: workspace.activePanel,
        id: newTabId(),
        location: folderOf(tab),
        defaults: tabDefaults,
      });
    },
  },
  {
    id: "tab.close",
    titleKey: "commands.tab.close",
    icon: "closeTab",
    // The target tab (a middle click on its header), else the active one; never a locked one. A
    // panel's last tab closes too: a new tab on the home folder takes its place.
    isEnabled: (context) => {
      const tab = targetTab(context);
      return tab !== undefined && canCloseTab(context.workspace, tab.id);
    },
    run: (context) => {
      const tab = targetTab(context);
      if (tab === undefined) return;
      context.dispatch({ type: "closeTab", tabId: tab.id, ...lastTabReplacement(context, tab.id) });
    },
  },
  ...(["previous", "next"] as const).map(
    (direction): BrowseCommand => ({
      id: `tab.${direction}`,
      titleKey: `commands.tab.${direction}`,
      icon: direction === "next" ? "nextTab" : "previousTab",
      isEnabled: (context) => tabsInReach(context).length > 1,
      run: (context) => {
        const step = direction === "next" ? 1 : -1;
        if (context.layout === "single") {
          context.dispatch({ type: "activateTab", tabId: stripNeighbour(context.workspace, step) });
          return;
        }
        const { workspace } = context;
        const panel = workspace.panels[workspace.activePanel];
        const index = panel.tabs.findIndex((tab) => tab.id === panel.activeTabId);
        const target = panel.tabs[(index + step + panel.tabs.length) % panel.tabs.length];
        if (target !== undefined) context.dispatch({ type: "activateTab", tabId: target.id });
      },
    }),
  ),
  ...Array.from(
    { length: 9 },
    (_, index): BrowseCommand => ({
      id: `tab.goto${index + 1}`,
      titleKey: `commands.tab.goto${index + 1}`,
      icon: "gotoTab",
      isEnabled: (context) => tabsInReach(context).length > index,
      run: (context) => {
        const target = tabsInReach(context)[index];
        if (target !== undefined) context.dispatch({ type: "activateTab", tabId: target });
      },
    }),
  ),
  {
    id: "tab.toggleLock",
    titleKey: "commands.tab.toggleLock",
    icon: "lock",
    // The menu says what a choice does: "Lock tab", or "Unlock tab" on a locked tab.
    variants: [
      variant("tabLocked", { titleKey: "tabMenu.unlock", icon: "unlock" }),
      variant("!tabLocked", { titleKey: "tabMenu.lock" }),
    ],
    run: ({ workspace, dispatch }) => {
      const tab = activeTab(workspace);
      dispatch({ type: "setLocked", tabId: tab.id, locked: !tab.locked });
    },
  },
];
