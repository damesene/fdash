/**
 * Commands of the app shell that open its own views: the bookmarks dialog (roots, bookmarks and
 * saved tab sets), the active panel's bookmark hotlist and the settings. Headers, menus and keys
 * run them by id like any other command.
 */
import type { Command } from "./command-registry.ts";

export interface ShellCommandContext {
  /** Opens roots, bookmarks and saved tab sets. */
  readonly showBookmarks: () => void;
  /** Opens the active panel's bookmark hotlist at its path row's star (Ctrl+D). */
  readonly openHotlist: () => void;
  /** Whether the settings loaded (they cannot be edited otherwise). */
  readonly settingsAvailable: boolean;
  readonly openSettings: () => void;
}

export const SHELL_COMMANDS: readonly Command<ShellCommandContext>[] = [
  {
    id: "bookmarks.show",
    titleKey: "commands.bookmarks.show",
    icon: "bookmarks",
    run: (context) => context.showBookmarks(),
  },
  {
    id: "bookmarks.hotlist",
    titleKey: "commands.bookmarks.hotlist",
    icon: "hotlist",
    run: (context) => context.openHotlist(),
  },
  {
    id: "settings.open",
    titleKey: "commands.settings.open",
    icon: "settings",
    isEnabled: (context) => context.settingsAvailable,
    run: (context) => context.openSettings(),
  },
];
