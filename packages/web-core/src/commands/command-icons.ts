/**
 * The icons of commands, by meaning (owner decision 2026-12-20): every action has an icon and a
 * title, and is drawn as an icon on a bar or as icon and title in a menu. A command names its icon
 * here as data (web-core has no React); ui-kit's `Icon` decides how each name looks, and apps/web
 * tests that ui-kit knows every name listed here.
 */
export const COMMAND_ICONS = [
  // Files and folders
  "open",
  "openInNewTab",
  "contextMenu",
  "download",
  "downloadItems",
  "downloadAs",
  "upload",
  "newFolder",
  "rename",
  "delete",
  "copyTo",
  "moveTo",
  "viewFile",
  "fullWindow",
  "leaveFullWindow",
  "openWith",
  "info",
  // The clipboard
  "copy",
  "cut",
  "paste",
  "discard",
  // Selection and cursor
  "selectAll",
  "invert",
  "clearSelection",
  "toggleSelect",
  "cursorUp",
  "cursorDown",
  "pageUp",
  "pageDown",
  "first",
  "last",
  "extendUp",
  "extendDown",
  // View
  "refresh",
  "showHidden",
  "hideHidden",
  "sort",
  "sortName",
  "sortExt",
  "sortSize",
  "sortDate",
  "filter",
  // Navigation and the path
  "parent",
  "back",
  "forward",
  "roots",
  "editPath",
  "copyPath",
  // Panels and tabs
  "focusOther",
  "swapPanels",
  "newTab",
  "closeTab",
  "closeOthers",
  "closeAll",
  "tabToOther",
  "moveTabLeft",
  "moveTabRight",
  "moveTabToOther",
  "detachTab",
  "attachTab",
  "duplicateTab",
  "previousTab",
  "nextTab",
  "gotoTab",
  "lock",
  "unlock",
  "home",
  "saveTabSet",
  "openTabSet",
  // Bookmarks, jobs, settings
  "bookmark",
  "bookmarks",
  "bookmarkAdd",
  "bookmarkRemove",
  "moveUp",
  "moveDown",
  "hotlist",
  "jobs",
  "pin",
  "clearFinished",
  "answer",
  "cancel",
  "start",
  "resume",
  "retry",
  "remove",
  "dismiss",
  "settings",
  // A command without its own icon (a plugin's)
  "command",
  // Command categories (submenus of plugin commands): fdash's well-known ones, and the generic one
  "archive",
  "checksum",
  "category",
] as const;

export type CommandIcon = (typeof COMMAND_ICONS)[number];

/** The icon of a command that names none (a plugin's command). */
export const GENERIC_COMMAND_ICON: CommandIcon = "command";

/** A command's icon, the generic one when it names none or is unknown. */
export function commandIcon(command: { readonly icon?: CommandIcon } | undefined): CommandIcon {
  return command?.icon ?? GENERIC_COMMAND_ICON;
}
