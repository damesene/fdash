/**
 * Commands of the app shell that open its own views: the bookmarks (roots, bookmarks and saved tab
 * sets: a dialog, or on the single layout its full-screen "Bookmarks" page), the active panel's
 * bookmark hotlist and the settings. Headers, menus and keys run them by id like any other command.
 */
import type { Layout } from "../layout/layout-policy.ts";
import type { Command } from "./command-registry.ts";

export interface ShellCommandContext {
  /** The layout shown; `dual` when not given. */
  readonly layout?: Layout;
  /** Opens roots, bookmarks and saved tab sets in the bookmarks dialog. */
  readonly showBookmarks: () => void;
  /** Turns the single layout's pager to its "Bookmarks" page (the same page a swipe reveals). */
  readonly showBookmarksPage: () => void;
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
    // Owner decision 2026-12-21: the phone shows the full-screen page, never a second dialog.
    run: (context) => (context.layout === "single" ? context.showBookmarksPage() : context.showBookmarks()),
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
