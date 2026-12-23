/**
 * Commands of the app shell that open its own views: the places view (the roots and what modules
 * add, such as bookmarks and saved tab sets: a dialog, or on the single layout its full-screen
 * first page), the settings, About, and cancelling a scheduled restart. Headers, menus and keys run
 * them by id like any other command.
 */
import type { Layout } from "../layout/layout-policy.ts";
import type { Command } from "./command-registry.ts";

/**
 * A view a layout draws over its own parts when the shell asks (m6-change-amplification B5): the
 * single layout's places drawer. The shell keeps which one is shown and hands it to every layout
 * generically (`LayoutProps.surface`); a layout draws those it has. A new one is a member here.
 */
export type LayoutSurface = "places";

export interface ShellCommandContext {
  /** The layout shown; `dual` when not given. */
  readonly layout?: Layout;
  /** Opens the places view in a dialog. */
  readonly showPlaces: () => void;
  /** Shows a layout's own view (the single layout's places drawer, the same a swipe pulls in). */
  readonly showSurface: (surface: LayoutSurface) => void;
  /** Whether the settings loaded (they cannot be edited otherwise). */
  readonly settingsAvailable: boolean;
  readonly openSettings: () => void;
  /** Shows who made fdash, where its source is and which versions run (owner decision 2026-12-21). */
  readonly openAbout: () => void;
  /** Plugin changes wait for a restart, or a restart is scheduled (brief 11.11: Settings shows a dot). */
  readonly restartPending?: boolean;
  /** A restart waits for the running jobs (mode "After jobs finish"); it can be cancelled. */
  readonly restartScheduled?: boolean;
  readonly cancelRestart?: () => void;
}

export const SHELL_COMMANDS: readonly Command<ShellCommandContext>[] = [
  {
    id: "places.show",
    titleKey: "commands.places.show",
    icon: "bookmarks",
    // Owner decision 2026-12-21: the phone shows the full-screen page, never a second dialog.
    run: (context) => (context.layout === "single" ? context.showSurface("places") : context.showPlaces()),
  },
  {
    id: "settings.open",
    titleKey: "commands.settings.open",
    icon: "settings",
    isEnabled: (context) => context.settingsAvailable,
    attention: (context) =>
      context.restartPending === true ? "commands.settings.restartPending" : undefined,
    run: (context) => context.openSettings(),
  },
  {
    // Brief 11.11: the jobs panel offers it while queued jobs wait for the restart.
    id: "restart.cancel",
    titleKey: "commands.restart.cancel",
    icon: "cancel",
    isEnabled: (context) => context.restartScheduled === true && context.cancelRestart !== undefined,
    run: (context) => context.cancelRestart?.(),
  },
  {
    id: "app.about",
    titleKey: "commands.app.about",
    icon: "info",
    run: (context) => context.openAbout(),
  },
];
