/** The command registry, the commands and what bars and menus offer. */
export {
  type ActionBarInput,
  type ActionBarItem,
  type ActionBarMenu,
  actionBar,
  MENU_OPENING_COMMANDS,
  SELECTION_MENU_COMMAND_IDS,
  SORT_COMMAND_IDS,
  shownOnBar,
} from "./action-bar.ts";
export * from "./action-bar-order.ts";
export * from "./action-bar-plugins.ts";
export { type BarBadge, type BarItem, functionKeyItems } from "./bar-items.ts";
export {
  BOOKMARK_COMMANDS,
  BOOKMARK_ROW_ITEMS,
  type BookmarkContext,
  type BookmarkRowItem,
} from "./bookmark-commands.ts";
export { BROWSE_COMMANDS } from "./browse-commands.ts";
export type { BrowseContext } from "./browse-context.ts";
export * from "./command-icons.ts";
export {
  type CommandLook,
  type CommandVariant,
  commandLook,
  type LookSource,
  lookTitle,
  variant,
} from "./command-look.ts";
export { type Command, type CommandOutcome, CommandRegistry, commandTitle } from "./command-registry.ts";
export {
  type ActionItem,
  actionItems,
  FILE_COMMANDS,
  type FileAction,
  type FileContext,
  type TargetRequest,
} from "./file-commands.ts";
export {
  actionBarItems,
  type CommandMenuKind,
  FILE_MENU_COMMAND_IDS,
  type MenuCommandEntry,
  type MenuEntry,
  type MenuState,
  type MenuSubmenuEntry,
  menuCommandIds,
  menuEntries,
} from "./menus.ts";
export { navigateIn, parentOf } from "./navigation.ts";
export { isPluginCommandId, pluginCommandId } from "./plugin-command-id.ts";
export { SHELL_COMMANDS, type ShellCommandContext } from "./shell-commands.ts";
export {
  PATH_MENU_COMMAND_IDS,
  TAB_MENU_COMMAND_IDS,
  TAB_MENU_COMMANDS,
  type TabMenuContext,
} from "./tab-commands.ts";
export {
  type PlatformInfo,
  WEB_PLATFORM,
  type WhenContext,
  type WhenContextSource,
  whenContext,
  whenLookup,
} from "./when-context.ts";
