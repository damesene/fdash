import type { AppContext } from "../../ui/app-shell-parts.ts";

/**
 * The shell's own views the command context opens (the places view, a layout's drawer, settings,
 * About, the path editor, a panel's buttons, properties, the file and sort menus, a tab's own window): one group, built once by the app
 * shell from its menus, dialogs and layout surface, so a new view is a field here and its line
 * there, not a new dependency threaded through the shell context.
 */
export type ShellViews = Pick<
  AppContext,
  | "showPlaces"
  | "showSurface"
  | "settingsAvailable"
  | "openSettings"
  | "openAbout"
  | "editPath"
  | "focusButtons"
  | "showInfo"
  | "openContextMenu"
  | "openSortMenu"
  | "detachTab"
>;
