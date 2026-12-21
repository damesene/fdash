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
import type { ActionBarMode, ActionBarOrder } from "./action-bar-order.ts";
import type { CommandLook } from "./command-look.ts";
import { PATH_MENU_COMMAND_IDS, TAB_MENU_COMMAND_IDS } from "./tab-commands.ts";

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
  "entry.rename",
  "entry.delete",
  "folder.create",
  "selection.info",
];

/**
 * The app menu, opened from the logo at the start of the header (owner decision 2026-12-21): what
 * the header offered before the tabs moved into it. Later app-wide entries (About, the version) go
 * here too.
 */
export const APP_MENU_COMMAND_IDS: readonly string[] = ["file.upload", "settings.open"];

/**
 * A menu of commands: the file and tab context menus, the path bar menu, the app menu and the
 * action bar's menus.
 */
export type CommandMenuKind = "file" | "tab" | "path" | "app" | ActionBarMenu;

export interface MenuState {
  /** Whether the shown tab is in selection mode, and how many items are selected. */
  readonly selectionMode: boolean;
  readonly selectionCount: number;
  /** Whether a clipboard draft exists. */
  readonly hasDraft: boolean;
  /** The user's action bar lists and the bar's button slots per mode (More's content follows them). */
  readonly actionBar: {
    readonly order: ActionBarOrder;
    readonly slots: Readonly<Record<ActionBarMode, number>>;
  };
  /** Whether a command can run now (the command registry). */
  readonly isEnabled: (commandId: string) => boolean;
  /**
   * A command's title and icon now (`commandLook` with the state's when-clause lookup): variants
   * applied, a plugin's own icon and badge.
   */
  readonly lookOf: (commandId: string) => CommandLook;
  /**
   * Plugin commands placed in menus of file actions (`pluginMenuCommandIds`): listed after the
   * core's commands in the file context menu and in More while they are enabled; More leaves out
   * those the user put in the mode's action bar list (they show at their place there).
   */
  readonly pluginCommandIds?: readonly string[];
}

/** The action bar's items: the icons that fit, then More with the rest of the mode's list. */
export function actionBarItems(state: MenuState): readonly ActionBarItem[] {
  return actionBar({
    selectionMode: state.selectionMode,
    hasDraft: state.hasDraft,
    order: state.actionBar.order,
    slots: state.actionBar.slots[state.selectionMode ? "selection" : "browsing"],
    isEnabled: state.isEnabled,
  });
}

/** The menus whose commands do not depend on the action bar. */
const FIXED_MENUS: Readonly<Record<Exclude<CommandMenuKind, "more">, readonly string[]>> = {
  file: FILE_MENU_COMMAND_IDS,
  tab: TAB_MENU_COMMAND_IDS,
  path: PATH_MENU_COMMAND_IDS,
  app: APP_MENU_COMMAND_IDS,
  sort: SORT_COMMAND_IDS,
  selection: SELECTION_MENU_COMMAND_IDS,
};

/**
 * The commands a menu lists, in order. Of "Bookmark this folder" and "Remove bookmark" only the
 * one that applies is listed; a plugin command only where it can run (its `when` clause holds,
 * ADR-0025: an Unpack on a text file is hidden, not shown disabled); other commands are listed
 * even when they cannot run now (shown disabled).
 */
export function menuCommandIds(menu: CommandMenuKind, state: MenuState): readonly string[] {
  const inBarList = state.actionBar.order[state.selectionMode ? "selection" : "browsing"];
  const plugins =
    menu === "file" || menu === "more"
      ? (state.pluginCommandIds ?? []).filter(
          (id) => state.isEnabled(id) && !(menu === "more" && inBarList.includes(id)),
        )
      : [];
  const ids = [
    ...(menu === "more"
      ? actionBarItems(state).flatMap((item) =>
          item.kind === "menu" && item.menu === "more" ? item.commandIds : [],
        )
      : FIXED_MENUS[menu]),
    ...plugins,
  ];
  return ids.filter((id) => !(id === "bookmark.add" || id === "bookmark.remove") || state.isEnabled(id));
}

/** One item of a menu: the command, whether it can run now and its first key chord (the hint shown). */
export interface MenuEntry {
  readonly commandId: string;
  /** The command's title and icon now; the icon is drawn before the title. */
  readonly look: CommandLook;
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
    look: state.lookOf(commandId),
    enabled: state.isEnabled(commandId),
    shortcut: chordsOf(commandId)[0] ?? null,
  }));
}
