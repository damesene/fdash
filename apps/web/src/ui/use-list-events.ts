import type { VfsPathDto } from "@fdash/contracts";
import type { FileListColumn, RowClick } from "@fdash/ui-kit";
import {
  activeTab,
  clickRow,
  inSelectionMode,
  longPressRow,
  type PanelIndex,
  type Platform,
  type Row,
  tapRow,
  tapRowIcon,
} from "@fdash/web-core";
import { type RefObject, useRef } from "react";
import type { PressedRow } from "../features/drag/drag-layer.tsx";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { ListEvents } from "./panel-parts.tsx";

/** Haptic feedback when selection mode starts or a drop lands (brief 11.7 item 12). */
export const HAPTIC_MS = 20;

export interface ListEventsDeps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  /** Rows of each panel's active tab in view order. */
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  /** Rows visible at once per panel (PageUp and PageDown). */
  readonly pageSizes: RefObject<[number, number]>;
  readonly run: (commandId: string) => void;
  readonly openFile: (path: VfsPathDto) => void;
}

/**
 * What the file lists report, turned into workspace actions and commands: mouse clicks with
 * modifiers, taps on a row's icon (toggle its selection, with any pointer), finger taps elsewhere
 * on a row (open, also in selection mode) and long-presses (select, extend the range), brief 11.6
 * and 11.7 items 5 and 6 (owner decision 2026-12-20). Also keeps where the last pointer went down in a list
 * (a row, or none), where a long-press or a drag starts.
 */
export function useListEvents(deps: ListEventsDeps) {
  const pressed = useRef<PressedRow | null>(null);
  // A click that follows a long-press without a new press belongs to the long-press.
  const longPressed = useRef(false);
  const latest = useRef(deps);
  latest.current = deps;

  /** A finger held on a row: select, extend the range, or (on a selected row) let the drag start. */
  const longPress = () => {
    const { store, rowsRef, platform } = latest.current;
    const at = pressed.current;
    // A press on blank list space or the header holds no row: nothing to select (W-1).
    if (at === null || at.index === null) return;
    const tab = activeTab(store.getState(), at.panel);
    const outcome = longPressRow(tab, rowsRef.current[at.panel], at.index);
    if (outcome.intent !== "select") return;
    longPressed.current = true;
    store.dispatch({ type: "focusPanel", panel: at.panel });
    for (const action of outcome.actions) store.dispatch(action);
    if (!inSelectionMode(tab)) platform.vibrate(HAPTIC_MS);
  };

  const listEvents = (panel: PanelIndex): ListEvents => {
    const { store, rowsRef, pageSizes, run, openFile } = latest.current;
    return {
      onFocus: () => store.dispatch({ type: "focusPanel", panel }),
      onPageSize: (rows: number) => {
        pageSizes.current[panel] = rows;
      },
      onRowPress: (index: number | null) => {
        pressed.current = { panel, index };
        longPressed.current = false;
      },
      onRowClick: (index: number, click: RowClick) => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        store.dispatch({ type: "focusPanel", panel });
        const tab = activeTab(store.getState(), panel);
        const rows = rowsRef.current[panel];
        if (click.icon) {
          // The icon toggles the row's selection, also with nothing selected yet.
          const outcome = tapRowIcon(tab, rows, index);
          for (const action of outcome.actions) store.dispatch(action);
          if (outcome.intent === "open") run("entry.open");
          else if (!inSelectionMode(tab)) latest.current.platform.vibrate(HAPTIC_MS);
          return;
        }
        if (click.pointer !== "touch") {
          for (const action of clickRow(tab, rows, index, click)) store.dispatch(action);
          return;
        }
        // A finger taps the rest of the row: open it, also while items are selected.
        const outcome = tapRow(tab, rows, index);
        for (const action of outcome.actions) store.dispatch(action);
        if (outcome.intent === "open") run("entry.open");
      },
      onRowOpen: (index: number) => {
        const row = rowsRef.current[panel][index];
        if (row === undefined) return;
        store.dispatch({ type: "focusPanel", panel });
        store.dispatch({ type: "setCursor", name: row.name });
        run("entry.open");
      },
      onSort: (column: FileListColumn) => {
        store.dispatch({ type: "focusPanel", panel });
        run(`view.sortBy.${column}`);
      },
      onDownloadCurrent: () => {
        const location = activeTab(store.getState(), panel).location;
        if (location !== null) openFile(location);
      },
    };
  };

  return { pressed, longPress, listEvents };
}
