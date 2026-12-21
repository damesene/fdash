/**
 * The app's half of a feature module (AGENTS.md "Features are modules"): a folder under
 * `apps/web/src/modules/` with an `index.ts` exporting a {@link WebModule}, wired in at one place,
 * `modules/registry.ts`. It runs only while its web-core half (same id) is switched on in the
 * web-core registry. The shell knows modules only through the extension points below: commands, a
 * narrowing of a tab's view, typing in a file list and a footer at the bottom of a panel.
 */
import type { Command, ListingNarrowing, PanelIndex, TabState } from "@fdash/web-core";
import type { ReactNode } from "react";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { UserDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { AppContext } from "../ui/app-shell-parts.ts";

/** What the shell offers a module. */
export interface ModuleHost {
  readonly store: WorkspaceStore;
  /** Runs a command by id (the module's own too), as keys and buttons do. */
  readonly run: (commandId: string, extra?: RunExtra) => void;
  /** Puts the focus in a panel's list; `firstRow` also puts its cursor on the first row shown. */
  readonly focusList: (panel: PanelIndex, options?: { readonly firstRow?: boolean }) => void;
  /** The module's per-user data in the core's store (ADR-0032), by its `defineUserData` declaration. */
  readonly userData: UserDataAccess;
}

/** What the footer at the bottom of a panel gets (above its status line; on a phone above the action bar). */
export interface PanelFooterProps {
  readonly panel: PanelIndex;
  /** The tab the panel shows. */
  readonly tabId: string;
}

/** A module running in the shell. */
export interface ModuleInstance {
  /**
   * Calls the listener when what the module contributes changed (the shell renders again). A
   * module watches the shell (the workspace store) only while it has listeners.
   */
  readonly subscribe: (listener: () => void) => () => void;
  readonly commands?: readonly Command<AppContext>[];
  /** How a tab's view is narrowed, `null` when it is not; the same object while nothing changed. */
  readonly narrowing?: (tab: TabState) => ListingNarrowing | null;
  /** Text typed in a file list (a printable character); whether the module took it. */
  readonly type?: (text: string) => boolean;
  /** What the module shows at the bottom of a panel (`null`: nothing). */
  readonly panelFooter?: (props: PanelFooterProps) => ReactNode;
}

export interface WebModule {
  /** The id of the module, the same as its web-core half's. */
  readonly id: string;
  /** English strings, merged into the app's dictionary (commands' titles under `commands`). */
  readonly strings?: Readonly<Record<string, unknown>>;
  /** Starts the module once per app shell. */
  readonly create: (host: ModuleHost) => ModuleInstance;
}
