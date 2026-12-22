/**
 * Commands of the app shell that open its own views: the places view (the roots and what modules
 * add, such as bookmarks and saved tab sets: a dialog, or on the single layout its full-screen
 * first page) and the settings. Headers, menus and keys run them by id like any other command.
 */
import type { Layout } from "../layout/layout-policy.ts";
import type { Command } from "./command-registry.ts";

export interface ShellCommandContext {
  /** The layout shown; `dual` when not given. */
  readonly layout?: Layout;
  /** Opens the places view in a dialog. */
  readonly showPlaces: () => void;
  /** Turns the single layout's pager to its places page (the same page a swipe reveals). */
  readonly showPlacesPage: () => void;
  /** Whether the settings loaded (they cannot be edited otherwise). */
  readonly settingsAvailable: boolean;
  readonly openSettings: () => void;
  /** Shows who made fdash, where its source is and which versions run (owner decision 2026-12-21). */
  readonly openAbout: () => void;
}

export const SHELL_COMMANDS: readonly Command<ShellCommandContext>[] = [
  {
    id: "places.show",
    titleKey: "commands.places.show",
    icon: "bookmarks",
    // Owner decision 2026-12-21: the phone shows the full-screen page, never a second dialog.
    run: (context) => (context.layout === "single" ? context.showPlacesPage() : context.showPlaces()),
  },
  {
    id: "settings.open",
    titleKey: "commands.settings.open",
    icon: "settings",
    isEnabled: (context) => context.settingsAvailable,
    run: (context) => context.openSettings(),
  },
  {
    id: "app.about",
    titleKey: "commands.app.about",
    icon: "info",
    run: (context) => context.openAbout(),
  },
];
