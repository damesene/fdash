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
 * Commands the action bar's "More" menu may list (owner decision 2026-12-20): only what acts on the
 * cursor's entry, the selection or the folder shown. Navigation (Back is the phone's button, up is
 * a crumb), Refresh and hidden files (on the bar, pull to refresh), tabs and tab sets (the tab
 * menu), bookmarks (the path row's star), the path (its ⋮ menu), jobs (their indicator) and
 * "Clear selection" (Done) live elsewhere, so More does not repeat them.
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
];

/**
 * The file context menu (right button held, Shift+F10, the ContextMenu key; owner decision
 * 2026-12-20): what can be done with the cursor row or the selection, and in the folder.
 */
export const FILE_MENU_COMMAND_IDS: readonly string[] = [
  "entry.open",
  "entry.openInNewTab",
  "entry.download",
  "clipboard.copy",
  "clipboard.cut",
  "clipboard.paste",
  "file.copyTo",
  "file.moveTo",
  "entry.rename",
  "entry.delete",
  "folder.create",
  "selection.info",
];

/** A menu of commands: the file and tab context menus, the path bar menu and the action bar's menus. */
export type CommandMenuKind = "file" | "tab" | "path" | ActionBarMenu;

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
    isEnabled: state.isEnabled,
  });
}

/** The menus whose commands do not depend on the action bar. */
const FIXED_MENUS: Readonly<Record<Exclude<CommandMenuKind, "more">, readonly string[]>> = {
  file: FILE_MENU_COMMAND_IDS,
  tab: TAB_MENU_COMMAND_IDS,
  path: PATH_MENU_COMMAND_IDS,
  sort: SORT_COMMAND_IDS,
  selection: SELECTION_MENU_COMMAND_IDS,
};

/**
 * The commands a menu lists, in order. Of "Bookmark this folder" and "Remove bookmark" only the
 * one that applies is listed; other commands are listed even when they cannot run now (shown
 * disabled).
 */
export function menuCommandIds(menu: CommandMenuKind, state: MenuState): readonly string[] {
  const ids =
    menu === "more"
      ? actionBarItems(state).flatMap((item) =>
          item.kind === "menu" && item.menu === "more" ? item.commandIds : [],
        )
      : FIXED_MENUS[menu];
  return ids.filter((id) => !(id === "bookmark.add" || id === "bookmark.remove") || state.isEnabled(id));
}

/** One item of a menu: the command, whether it can run now and its first key chord (the hint shown). */
export interface MenuEntry {
  readonly commandId: string;
  readonly enabled: boolean;
  readonly shortcut: string | null;
}

/**
 * The items a menu shows (`menuCommandIds`), each with whether it can run now and the shortcut hint
 * from the keymap (`chordsOf`, the first chord bound to the command).
 */
export function menuEntries(
  menu: CommandMenuKind,
  state: MenuState,
  chordsOf: (commandId: string) => readonly string[],
): readonly MenuEntry[] {
  return menuCommandIds(menu, state).map((commandId) => ({
    commandId,
    enabled: state.isEnabled(commandId),
    shortcut: chordsOf(commandId)[0] ?? null,
  }));
}
