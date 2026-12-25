/**
 * Commands of the tab menu and the path bar menu (brief 11.7 item 9, 11.5): close others,
 * duplicate, set as home and copy the folder's path (modules add entries, such as saving the
 * tabs as a set or bookmarking the folder), and Go home, which opens the folder set as home (the
 * path bar's button, owner decision 2026-12-22), or the roots while none is set. The tab menu acts on the active tab (a
 * long-press or right-click on a tab header activates it first). Calls that leave the model go
 * through the context.
 */

import type { VfsPathDto } from "@fdash-app/contracts";
import { activeTab, canOpenTab, folderOf, type PanelIndex } from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";
import type { CommandIcon } from "./command-icons.ts";
import type { Command } from "./command-registry.ts";
import { navigateIn } from "./navigation.ts";
import { placeTab } from "./tab-place.ts";

export interface TabMenuContext extends BrowseContext {
  /** Makes `path` the user's home folder (settings); `null` makes the roots overview home. */
  readonly setHome: (path: VfsPathDto | null) => void;
  /** The user's home folder (settings); `null` while none is set. */
  readonly homeFolder: VfsPathDto | null;
  /** Puts the folder's path (text form) on the system clipboard. */
  readonly copyPath: (path: VfsPathDto) => void;
}

type TabCommand = Command<TabMenuContext>;

const otherPanel = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

const folder = (context: TabMenuContext): VfsPathDto | null => folderOf(activeTab(context.workspace));

function onFolder(
  id: string,
  titleKey: string,
  icon: CommandIcon,
  run: (context: TabMenuContext, path: VfsPathDto) => void,
) {
  return {
    id,
    titleKey,
    icon,
    isEnabled: (context: TabMenuContext) => folder(context) !== null,
    run: (context: TabMenuContext) => {
      const path = folder(context);
      if (path !== null) run(context, path);
    },
  } satisfies TabCommand;
}

export const TAB_MENU_COMMANDS: readonly TabCommand[] = [
  {
    id: "tab.closeOthers",
    titleKey: "commands.tab.closeOthers",
    icon: "closeOthers",
    isEnabled: ({ workspace }) => {
      const { tabs, activeTabId } = workspace.panels[workspace.activePanel];
      return tabs.some((tab) => tab.id !== activeTabId && !tab.locked);
    },
    run: ({ workspace, dispatch }) => dispatch({ type: "closeOtherTabs", tabId: activeTab(workspace).id }),
  },
  {
    id: "tab.closeAll",
    titleKey: "commands.tab.closeAll",
    icon: "closeAll",
    // Every unlocked tab of both panels but each panel's active one (a panel keeps a tab).
    isEnabled: ({ workspace }) =>
      workspace.panels.some((panel) => panel.tabs.some((tab) => tab.id !== panel.activeTabId && !tab.locked)),
    run: ({ workspace, dispatch }) => {
      const active = workspace.activePanel;
      for (const panel of [otherPanel(active), active]) {
        dispatch({ type: "closeOtherTabs", tabId: workspace.panels[panel].activeTabId });
      }
    },
  },
  {
    id: "tab.copyToOther",
    titleKey: "commands.tab.copyToOther",
    icon: "tabToOther",
    // A new tab at the end of the other panel on the same folder, shown there; the keyboard stays
    // here (`copyTab`, as a Ctrl-drop of the tab on that strip).
    run: (context) => {
      const panel = otherPanel(context.workspace.activePanel);
      const slot = { panel, index: context.workspace.panels[panel].tabs.length };
      placeTab(context, { tabId: activeTab(context.workspace).id, slot, copy: true });
    },
  },
  {
    id: "tab.duplicate",
    titleKey: "commands.tab.duplicate",
    icon: "duplicateTab",
    isEnabled: ({ workspace }) => canOpenTab(workspace, workspace.activePanel),
    run: ({ workspace, dispatch, newTabId }) =>
      dispatch({ type: "duplicateTab", tabId: activeTab(workspace).id, id: newTabId() }),
  },
  {
    id: "tab.setHome",
    titleKey: "commands.tab.setHome",
    icon: "home",
    // The roots overview may be home too (owner 2026-12-22): it is the home of a user with none set.
    run: (context) => context.setHome(folder(context)),
  },
  onFolder("path.copy", "commands.path.copy", "copyPath", (context, path) => context.copyPath(path)),
  {
    id: "navigate.home",
    titleKey: "commands.navigate.home",
    icon: "home",
    // Like a typed path: a new trail starts at home, and a locked tab opens it in a new tab. With
    // no home folder set, home is the roots overview (owner 2026-12-22), as for a new tab.
    run: (context) =>
      navigateIn(context, context.workspace.activePanel, context.homeFolder, null, { freshTrail: true }),
  },
];

/** The tab menu's commands in the order shown (brief 11.7 item 9). */
export const TAB_MENU_COMMAND_IDS: readonly string[] = [
  "tab.close",
  "tab.closeOthers",
  "tab.closeAll",
  "tab.copyToOther",
  "tab.moveToOther",
  "tab.detach",
  "tab.moveLeft",
  "tab.moveRight",
  "tab.duplicate",
  "tab.toggleLock",
  "tab.setHome",
];

/** The path bar menu's commands (brief 11.7 item 9). */
export const PATH_MENU_COMMAND_IDS: readonly string[] = ["path.edit", "path.copy"];
