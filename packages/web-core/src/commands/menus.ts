/**
 * Which commands the action bar and the shell's menus list (brief 11.7 items 7 and 9). The app
 * shows them and runs the chosen id through the command registry; what is listed is decided here.
 */

import { ENABLED_MODULES } from "../modules/registry.ts";
import {
  type ActionBarItem,
  type ActionBarMenu,
  actionBar,
  SELECTION_MENU_COMMAND_IDS,
  SORT_COMMAND_IDS,
} from "./action-bar.ts";
import type { ActionBarMode, ActionBarOrder } from "./action-bar-order.ts";
import type { CommandGroup } from "./command-group.ts";
import type { CommandLook } from "./command-look.ts";
import { groupEntries } from "./group-entries.ts";
import { PATH_MENU_COMMAND_IDS, TAB_MENU_COMMAND_IDS } from "./tab-commands.ts";

/**
 * The file context menu (right button held, Shift+F10, the ContextMenu key; owner decision
 * 2026-12-20): what can be done with the cursor row or the selection, and in the folder.
 */
export const FILE_MENU_COMMAND_IDS: readonly string[] = [
  "entry.open",
  "entry.view",
  "entry.openWith",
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
 * the header offered before the tabs moved into it, and About at its end (owner decision 2026-12-21).
 */
export const APP_MENU_COMMAND_IDS: readonly string[] = ["file.upload", "settings.open", "app.about"];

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
  /** The group whose submenu lists a plugin command (`Command.group`); none: flat. */
  readonly groupOf?: (commandId: string) => CommandGroup | undefined;
  /** The title a look shows (translated), for sorting the plugins' entries; default its own text or key. */
  readonly titleOf?: (look: CommandLook) => string;
  /** What waits behind a command (`Command.attention`): an i18next key, or `undefined`. */
  readonly attentionOf?: (commandId: string) => string | undefined;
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
type FixedMenu = Exclude<CommandMenuKind, "more">;

/** A core menu with the entries the enabled modules add to it, each after the item it names. */
function withModuleMenuEntries(menu: FixedMenu, core: readonly string[]): readonly string[] {
  return ENABLED_MODULES.menus
    .filter((entry) => entry.menu === menu)
    .reduce<readonly string[]>((list, entry) => {
      const after = list.indexOf(entry.after);
      const at = after === -1 ? list.length : after + 1;
      return [...list.slice(0, at), entry.commandId, ...list.slice(at)];
    }, core);
}

const FIXED_MENUS: Readonly<Record<FixedMenu, readonly string[]>> = {
  file: withModuleMenuEntries("file", FILE_MENU_COMMAND_IDS),
  tab: withModuleMenuEntries("tab", TAB_MENU_COMMAND_IDS),
  path: withModuleMenuEntries("path", PATH_MENU_COMMAND_IDS),
  app: withModuleMenuEntries("app", APP_MENU_COMMAND_IDS),
  sort: withModuleMenuEntries("sort", SORT_COMMAND_IDS),
  selection: withModuleMenuEntries("selection", SELECTION_MENU_COMMAND_IDS),
};

/** Module entries listed only while they can run (`MenuContribution.onlyWhenEnabled`). */
const ONLY_WHEN_ENABLED: ReadonlySet<string> = new Set(
  ENABLED_MODULES.menus.filter((entry) => entry.onlyWhenEnabled === true).map((entry) => entry.commandId),
);

/**
 * The commands a menu lists, in order: the core's with the modules' entries, then the plugins'
 * (`pluginCommandIds`). A module entry marked `onlyWhenEnabled` is listed only where it can run
 * (of a module's "Bookmark this folder" and "Remove bookmark" only the one that applies); a plugin
 * command only where it can run (its `when` clause holds, ADR-0025: an Unpack on a text file is
 * hidden, not shown disabled); other commands are listed even when they cannot run now (shown
 * disabled).
 */
export function menuCommandIds(menu: CommandMenuKind, state: MenuState): readonly string[] {
  const { core, plugins } = menuParts(menu, state);
  return [...core, ...plugins];
}

/**
 * What waits behind a menu's commands (the first one's `attention`, an i18next key): the button
 * that opens the menu shows a dot too (brief 11.11: the logo, for Settings in the app menu).
 */
export function menuAttention(menu: CommandMenuKind, state: MenuState): string | undefined {
  const { attentionOf } = state;
  if (attentionOf === undefined) return undefined;
  return menuCommandIds(menu, state)
    .map((commandId) => attentionOf(commandId))
    .find((attention) => attention !== undefined);
}

function menuParts(
  menu: CommandMenuKind,
  state: MenuState,
): { readonly core: readonly string[]; readonly plugins: readonly string[] } {
  const inBarList = state.actionBar.order[state.selectionMode ? "selection" : "browsing"];
  const plugins =
    menu === "file" || menu === "more"
      ? (state.pluginCommandIds ?? []).filter(
          (id) => state.isEnabled(id) && !(menu === "more" && inBarList.includes(id)),
        )
      : [];
  const core =
    menu === "more"
      ? actionBarItems(state).flatMap((item) =>
          item.kind === "menu" && item.menu === "more" ? item.commandIds : [],
        )
      : FIXED_MENUS[menu];
  return {
    core: core.filter((id) => !ONLY_WHEN_ENABLED.has(id) || state.isEnabled(id)),
    plugins,
  };
}

/** One command of a menu: whether it can run now and its first key chord (the hint shown). */
export interface MenuCommandEntry {
  readonly kind: "command";
  readonly commandId: string;
  /** The command's title and icon now; the icon is drawn before the title. */
  readonly look: CommandLook;
  readonly enabled: boolean;
  readonly shortcut: string | null;
  /** A separator line goes before it: the plugins' entries start after the core's. */
  readonly separatorBefore?: true;
  /** What waits behind it (`Command.attention`), as an i18next key; its item shows a dot. */
  readonly attention?: string;
}

/**
 * A category's submenu (owner decision 2026-12-21): its title and icon, and the commands it lists
 * (each with its own shortcut hint).
 */
export interface MenuSubmenuEntry {
  readonly kind: "submenu";
  /** The category id. */
  readonly id: string;
  readonly look: CommandLook;
  readonly children: readonly MenuCommandEntry[];
  readonly separatorBefore?: true;
}

/** One item of a menu: a command, or a submenu of commands. */
export type MenuEntry = MenuCommandEntry | MenuSubmenuEntry;

/**
 * The items a menu shows: the core's commands (`menuCommandIds`), then, after a separator, the
 * plugins' entries, sorted by title, a group with two or more commands as a submenu
 * (`groupEntries`; modules assign the groups). Each command with whether it can run now and the shortcut hint
 * from the keymap (`chordsOf`, the first chord bound to the command).
 */
export function menuEntries(
  menu: CommandMenuKind,
  state: MenuState,
  chordsOf: (commandId: string) => readonly string[],
): readonly MenuEntry[] {
  const { core, plugins } = menuParts(menu, state);
  const entry = (commandId: string): MenuCommandEntry => {
    const attention = state.attentionOf?.(commandId);
    return {
      kind: "command",
      commandId,
      look: state.lookOf(commandId),
      enabled: state.isEnabled(commandId),
      shortcut: chordsOf(commandId)[0] ?? null,
      ...(attention === undefined ? {} : { attention }),
    };
  };
  const grouped = groupEntries(
    plugins.map((commandId) => ({ ...entry(commandId), group: state.groupOf?.(commandId) })),
    state.titleOf ?? ((look) => look.title ?? look.titleKey),
  ).map((part): MenuEntry => {
    if (part.kind === "item") return withoutGroup(part.item);
    return {
      kind: "submenu",
      id: part.group.id,
      look: part.group.look,
      children: part.items.map(withoutGroup),
    };
  });
  const [first, ...rest] = grouped;
  return [
    ...core.map(entry),
    ...(first === undefined ? [] : [core.length > 0 ? { ...first, separatorBefore: true as const } : first]),
    ...rest,
  ];
}

function withoutGroup({
  group: _group,
  ...item
}: MenuCommandEntry & { readonly group?: unknown }): MenuCommandEntry {
  return item;
}
