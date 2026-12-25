import { formatPathText } from "@fdash-app/contracts";
import { activeTab, cursorAfterRowsChange, folderData, type PanelIndex, type Row } from "@fdash-app/web-core";
import { useEffect, useRef } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { NarrowingOf, PanelView } from "./use-panel-view.ts";

/** The rows a panel last showed, and what they were the rows of. */
interface Shown {
  readonly tabId: string;
  /** The folder and the narrowing: rows of another folder or narrowing are not compared. */
  readonly source: string;
  readonly rows: readonly Row[];
}

/**
 * The cursor keeps its place when its row goes away (web-core `cursorAfterRowsChange`, owner
 * decision 2026-12-21): when the same tab shows the same folder with the same narrowing and the
 * cursor's row is gone, the cursor goes to the row below it that is still there, else above.
 * A narrowing that changes is left to `useNarrowedSelection`.
 */
export function useCursorKeepsPlace(
  store: WorkspaceStore,
  views: readonly [PanelView, PanelView],
  narrowingOf: NarrowingOf,
): void {
  const shown = useRef<[Shown | null, Shown | null]>([null, null]);
  const [left, right] = views;
  const leftRows = left.status === "ready" ? left.rows : null;
  const rightRows = right.status === "ready" ? right.rows : null;
  useEffect(() => {
    for (const [panel, rows] of [
      [0, leftRows],
      [1, rightRows],
    ] as const satisfies readonly (readonly [PanelIndex, readonly Row[] | null])[]) {
      if (rows === null) continue;
      const tab = activeTab(store.getState(), panel);
      const folder = folderData(tab);
      if (folder === undefined || folder.location === null) continue;
      const source = JSON.stringify([
        formatPathText(folder.location),
        narrowingOf(tab)?.serverFilter ?? null,
      ]);
      const before = shown.current[panel];
      shown.current[panel] = { tabId: tab.id, source, rows };
      if (before === null || before.tabId !== tab.id || before.source !== source) continue;
      const cursor = cursorAfterRowsChange(before.rows, rows, folder.cursor);
      if (cursor !== undefined) store.dispatch({ type: "setCursor", name: cursor, tabId: tab.id });
    }
  }, [store, leftRows, rightRows, narrowingOf]);
}
