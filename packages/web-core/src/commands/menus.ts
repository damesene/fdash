/**
 * Which commands the action bar and the shell's menus list (brief 11.7 items 7 and 9). The app
 * shows them and runs the chosen id through the command registry; what is listed is decided here.
 */
import {
  type ActionBarItem,
  type ActionBarMenu,
  actionBar,
  SELECTION_MENU_COMMAND_IDS,
  SORT_COMMAND_IDS,
} from "./action-bar.ts";
import { PATH_MENU_COMMAND_IDS, TAB_MENU_COMMAND_IDS } from "./tab-commands.ts";

/**
 * Commands the action bar's "More" menu may list: user actions, not cursor moves, tab jumps or
 * commands that need a target (a job, a draft, a tab set).
 */
export const MORE_MENU_COMMAND_IDS: readonly string[] = [
  "file.copyTo",
  "file.moveTo",
  "clipboard.copy",
  "clipboard.cut",
  "clipboard.paste",
  "entry.rename",
  "entry.delete",
  "entry.download",
  "folder.create",
  "file.upload",
  "selection.all",
  "selection.invert",
  "selection.info",
  "selection.clear",
  "view.toggleHidden",
  "view.refresh",
  "navigate.parent",
  "navigate.back",
  "navigate.forward",
  "tab.new",
  "tab.close",
  "tab.duplicate",
  "tab.toggleLock",
  "tabSet.save",
  "bookmark.add",
  "bookmark.remove",
  "path.edit",
  "path.copy",
  "jobs.toggle",
];

/** A menu of commands: the tab menu, the path bar menu and the action bar's menus. */
export type CommandMenuKind = "tab" | "path" | ActionBarMenu;

export interface MenuState {
  /** Whether the shown tab is in selection mode, and how many items are selected. */
  readonly selectionMode: boolean;
  readonly selectionCount: number;
  /** Whether a clipboard draft exists. */
  readonly hasDraft: boolean;
  /** Whether a command can run now (the command registry). */
  readonly isEnabled: (commandId: string) => boolean;
}

/** The action bar's items: the "More" menu lists the enabled commands of the allow-list. */
export function actionBarItems(state: MenuState): readonly ActionBarItem[] {
  return actionBar({
    selectionMode: state.selectionMode,
    selectionCount: state.selectionCount,
    hasDraft: state.hasDraft,
    enabledCommandIds: MORE_MENU_COMMAND_IDS.filter(state.isEnabled),
  });
}

/**
 * The commands a menu lists, in order. Of "Bookmark this folder" and "Remove bookmark" only the
 * one that applies is listed; other commands are listed even when they cannot run now (shown
 * disabled).
 */
export function menuCommandIds(menu: CommandMenuKind, state: MenuState): readonly string[] {
  const ids =
    menu === "tab"
      ? TAB_MENU_COMMAND_IDS
      : menu === "path"
        ? PATH_MENU_COMMAND_IDS
        : menu === "sort"
          ? SORT_COMMAND_IDS
          : menu === "selection"
            ? SELECTION_MENU_COMMAND_IDS
            : actionBarItems(state).flatMap((item) =>
                item.kind === "menu" && item.menu === "more" ? item.commandIds : [],
              );
  return ids.filter((id) => !(id === "bookmark.add" || id === "bookmark.remove") || state.isEnabled(id));
}
