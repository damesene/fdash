import { activeTab, folderData, narrowingChange, type PanelIndex } from "@fdash-app/web-core";
import { useEffect } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { PanelView } from "./use-panel-view.ts";

/**
 * Marks and cursor of a narrowed view (owner decision 2026-12-21, web-core `narrowingChange`):
 * marked rows the narrowing hides are unmarked, for good; the active panel's cursor moves to the
 * first row shown when its row is hidden. Runs whenever a narrowed view has its rows.
 */
export function useNarrowedSelection(store: WorkspaceStore, views: readonly [PanelView, PanelView]): void {
  const [left, right] = views;
  const leftRows = left.narrowed !== null && left.status === "ready" ? left.rows : null;
  const rightRows = right.narrowed !== null && right.status === "ready" ? right.rows : null;
  useEffect(() => {
    for (const [panel, rows] of [
      [0, leftRows],
      [1, rightRows],
    ] as const satisfies readonly (readonly [PanelIndex, PanelView["rows"] | null])[]) {
      if (rows === null) continue;
      const state = store.getState();
      const tab = activeTab(state, panel);
      const folder = folderData(tab);
      if (folder === undefined) continue;
      const change = narrowingChange(folder, rows);
      if (change.unmark.length > 0) {
        store.dispatch({ type: "select", names: change.unmark, mode: "remove", tabId: tab.id });
      }
      if (change.cursor !== undefined && state.activePanel === panel) {
        store.dispatch({ type: "setCursor", name: change.cursor });
      }
    }
  }, [store, leftRows, rightRows]);
}
