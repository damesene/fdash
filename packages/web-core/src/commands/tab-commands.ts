/**
 * Commands of the tab menu and the path bar menu (brief 11.7 item 9, 11.5): close others,
 * duplicate, set as home, save the tabs as a set, open a saved set, bookmark the folder and copy
 * its path. The tab menu acts on the active tab (a long-press or right-click on a tab header
 * activates it first). Calls that leave the model go through the context.
 */

import type { BookmarkDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import { isBookmarked } from "../user-data/bookmarks.ts";
import { openTabSet } from "../user-data/tab-sets.ts";
import { activeTab, canOpenTab, type PanelIndex } from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";
import type { CommandIcon } from "./command-icons.ts";
import type { Command } from "./command-registry.ts";
import { go } from "./navigation.ts";

export interface TabMenuContext extends BrowseContext {
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  /** The saved set a command opens (a button of the bookmarks page). */
  readonly targetTabSetId?: string;
  /** The bookmark `bookmark.open` opens (an item of the hotlist). */
  readonly targetBookmark?: VfsPathDto;
  /** Makes `path` the user's home folder (settings). */
  readonly setHome: (path: VfsPathDto) => void;
  /** Asks for a name and saves the open tabs as a set. */
  readonly saveTabSet: () => void;
  readonly addBookmark: (path: VfsPathDto) => void;
  readonly removeBookmark: (path: VfsPathDto) => void;
  /** Puts the folder's path (text form) on the system clipboard. */
  readonly copyPath: (path: VfsPathDto) => void;
}

type TabCommand = Command<TabMenuContext>;

const otherPanel = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

const folder = (context: TabMenuContext): VfsPathDto | null => activeTab(context.workspace).location;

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
    // A new tab in the other panel on the same folder, shown there; the keyboard stays here.
    run: ({ workspace, dispatch, newTabId, tabDefaults }) => {
      const tab = activeTab(workspace);
      const here = workspace.activePanel;
      dispatch({
        type: "openTab",
        panel: otherPanel(here),
        id: newTabId(),
        location: tab.location,
        defaults: { sort: tab.sort, viewMode: tab.viewMode, showHidden: tab.showHidden },
        cursor: tab.cursor,
      });
      dispatch({ type: "focusPanel", panel: here });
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
  onFolder("tab.setHome", "commands.tab.setHome", "home", (context, path) => context.setHome(path)),
  {
    id: "tabSet.save",
    titleKey: "commands.tabSet.save",
    icon: "saveTabSet",
    isEnabled: ({ workspace }) =>
      workspace.panels.some((panel) => panel.tabs.some((tab) => tab.location !== null)),
    run: (context) => context.saveTabSet(),
  },
  {
    id: "tabSet.open",
    titleKey: "commands.tabSet.open",
    icon: "openTabSet",
    isEnabled: (context) => context.tabSets.some((set) => set.id === context.targetTabSetId),
    run: (context) => {
      const set = context.tabSets.find((candidate) => candidate.id === context.targetTabSetId);
      if (set !== undefined) context.dispatch(openTabSet(set, context.newTabId, context.tabDefaults));
    },
  },
  {
    ...onFolder("bookmark.add", "commands.bookmark.add", "bookmarkAdd", (context, path) =>
      context.addBookmark(path),
    ),
    isEnabled: (context) => {
      const path = folder(context);
      return path !== null && !isBookmarked(context.bookmarks, path);
    },
  },
  {
    ...onFolder("bookmark.remove", "commands.bookmark.remove", "bookmarkRemove", (context, path) =>
      context.removeBookmark(path),
    ),
    isEnabled: (context) => {
      const path = folder(context);
      return path !== null && isBookmarked(context.bookmarks, path);
    },
  },
  onFolder("path.copy", "commands.path.copy", "copyPath", (context, path) => context.copyPath(path)),
  {
    // A hotlist item: the bookmark opens in the active panel's tab (a new tab when it is locked).
    id: "bookmark.open",
    titleKey: "commands.bookmark.open",
    icon: "bookmark",
    isEnabled: (context) => context.targetBookmark !== undefined,
    run: (context) => {
      if (context.targetBookmark !== undefined) go(context, context.targetBookmark);
    },
  },
];

/** The tab menu's commands in the order shown (brief 11.7 item 9). */
export const TAB_MENU_COMMAND_IDS: readonly string[] = [
  "tab.close",
  "tab.closeOthers",
  "tab.closeAll",
  "tab.copyToOther",
  "tab.duplicate",
  "tab.toggleLock",
  "tab.setHome",
  "tabSet.save",
  "bookmark.add",
  "bookmark.remove",
];

/** The path bar menu's commands (brief 11.7 item 9). */
export const PATH_MENU_COMMAND_IDS: readonly string[] = ["path.edit", "path.copy"];
