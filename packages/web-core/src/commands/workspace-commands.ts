import type { WorkspaceAction, WorkspaceState } from "../model/workspace.ts";
import type { Command } from "./command-registry.ts";

/** What workspace commands need: the current state and a way to dispatch actions. */
export interface WorkspaceCommandContext {
  readonly workspace: WorkspaceState;
  readonly dispatch: (action: WorkspaceAction) => void;
  readonly newTabId: () => string;
}

export const WORKSPACE_COMMANDS: readonly Command<WorkspaceCommandContext>[] = [
  {
    id: "panel.focusOther",
    title: "Focus other panel",
    run: ({ workspace, dispatch }) =>
      dispatch({ type: "focusPanel", panel: workspace.activePanel === 0 ? 1 : 0 }),
  },
  {
    id: "tab.new",
    title: "New tab",
    run: ({ workspace, dispatch, newTabId }) => {
      const panel = workspace.panels[workspace.activePanel];
      const location = panel.tabs[panel.activeTab]?.location ?? null;
      dispatch({ type: "openTab", panel: workspace.activePanel, id: newTabId(), location });
    },
  },
  {
    id: "tab.close",
    title: "Close tab",
    isEnabled: ({ workspace }) => workspace.panels[workspace.activePanel].tabs.length > 1,
    run: ({ workspace, dispatch }) =>
      dispatch({
        type: "closeTab",
        panel: workspace.activePanel,
        tab: workspace.panels[workspace.activePanel].activeTab,
      }),
  },
  {
    id: "navigate.roots",
    title: "Go to roots overview",
    run: ({ dispatch }) => dispatch({ type: "navigate", location: null }),
  },
];
