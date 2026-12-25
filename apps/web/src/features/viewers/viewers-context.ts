import {
  type BrowseContext,
  type CommandRegistry,
  type ViewerOption,
  workspaceReducer,
} from "@fdash-app/web-core";
import { createContext, useContext } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/** What the views of viewers' tabs need of the shell. */
export interface ViewersView {
  /** The installed plugins are known; before that a viewer that is not found may still be there. */
  readonly loaded: boolean;
  readonly viewerOf: (viewerId: string) => ViewerOption | undefined;
  /** A page of a plugin's own, for the tab that shows it. */
  readonly pageOf: (pageId: string) => ViewerOption | undefined;
  /** Makes the tab the active one and runs a command, which then acts on it. */
  readonly run: (tabId: string, commandId: string) => void;
  /** Whether a command could run on the tab, were it the active one. */
  readonly isEnabled: (tabId: string, commandId: string) => boolean;
  /** The active viewer covers the window: its panel shows nothing meanwhile. */
  readonly fullWindow: boolean;
}

const ViewersContext = createContext<ViewersView | null>(null);

export const ViewersProvider = ViewersContext.Provider;

export function useViewersView(): ViewersView {
  const view = useContext(ViewersContext);
  if (view === null) throw new Error("useViewersView must be used inside ViewersProvider");
  return view;
}

/** Commands for a tab that may not be the active one: the other panel shows a viewer too. */
export function commandsOnTab<Context extends BrowseContext>(options: {
  readonly store: WorkspaceStore;
  readonly registry: CommandRegistry<Context>;
  readonly context: () => Context;
  readonly run: (commandId: string) => void;
}): Pick<ViewersView, "run" | "isEnabled"> {
  const { store, registry, context, run } = options;
  return {
    run: (tabId, commandId) => {
      store.dispatch({ type: "activateTab", tabId });
      run(commandId);
    },
    isEnabled: (tabId, commandId) => {
      const now = context();
      const workspace = workspaceReducer(now.workspace, { type: "activateTab", tabId });
      return registry.isEnabled(commandId, { ...now, workspace });
    },
  };
}
