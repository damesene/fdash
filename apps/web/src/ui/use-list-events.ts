import type { VfsPathDto } from "@fdash-app/contracts";
import type { FileListColumn, MenuAnchor, RowClick } from "@fdash-app/ui-kit";
import {
  activeFolder,
  inSelectionMode,
  longPressRow,
  type MenuScope,
  type MouseSettings,
  type PanelIndex,
  type Platform,
  type Row,
  tapRow,
  tapRowIcon,
} from "@fdash-app/web-core";
import { type RefObject, useRef } from "react";
import type { PressedRow } from "../features/drag/drag-layer.tsx";
import { HAPTIC_MS } from "../features/gestures/haptics.ts";
import { useListMouse } from "../features/shell/use-list-mouse.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { ListEvents } from "./panel-parts.tsx";

export interface ListEventsDeps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  /** Rows of each panel's active tab in view order. */
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  /** Rows visible at once per panel (PageUp and PageDown). */
  readonly pageSizes: RefObject<[number, number]>;
  readonly run: (commandId: string) => void;
  /** Downloads a file (the Download button of a link to a file, whose listing fails). */
  readonly downloadFile: (path: VfsPathDto) => void;
  /** The device settings "Mouse selection" and "Right button" (web-core pointer policy). */
  readonly mouse: MouseSettings;
  readonly menus: {
    /** Opens the file context menu at `anchor`, acting on `scope`. */
    readonly openFileMenu: (anchor: MenuAnchor, scope: MenuScope) => void;
    /** Receives each panel's list element (to anchor the context menu at the cursor row). */
    readonly listElement: (panel: PanelIndex) => (element: HTMLElement | null) => void;
  };
}

/**
 * What the file lists report, turned into workspace actions and commands: the mouse through the
 * web-core pointer policy (`useListMouse`, owner decision 2026-12-20), taps on a row's icon (toggle its selection, with any pointer), finger taps elsewhere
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
  const mouse = useListMouse({
    store: deps.store,
    rowsRef: deps.rowsRef,
    mouse: deps.mouse,
    run: deps.run,
    openFileMenu: deps.menus.openFileMenu,
  });

  /** A finger held on a row: select, extend the range, or (on a selected row) let the drag start. */
  const longPress = () => {
    const { store, rowsRef, platform } = latest.current;
    const at = pressed.current;
    // A press on blank list space or the header holds no row: nothing to select (W-1).
    if (at === null || at.index === null) return;
    const folder = activeFolder(store.getState(), at.panel);
    if (folder === undefined) return;
    const outcome = longPressRow(folder, rowsRef.current[at.panel], at.index);
    if (outcome.intent !== "select") return;
    longPressed.current = true;
    store.dispatch({ type: "focusPanel", panel: at.panel });
    for (const action of outcome.actions) store.dispatch(action);
    if (!inSelectionMode(folder)) platform.vibrate(HAPTIC_MS);
  };

  const listEvents = (panel: PanelIndex): ListEvents => {
    const { store, rowsRef, pageSizes, run, downloadFile } = latest.current;
    return {
      onFocus: () => store.dispatch({ type: "focusPanel", panel }),
      onPageSize: (rows: number) => {
        pageSizes.current[panel] = rows;
      },
      onListPointer: mouse.onListPointer(panel),
      onListElement: latest.current.menus.listElement(panel),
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
        const folder = activeFolder(store.getState(), panel);
        if (folder === undefined) return;
        const rows = rowsRef.current[panel];
        if (click.icon) {
          // The icon toggles the row's selection, also with nothing selected yet.
          const outcome = tapRowIcon(folder, rows, index);
          for (const action of outcome.actions) store.dispatch(action);
          if (outcome.intent === "open") run("entry.open");
          else if (!inSelectionMode(folder)) latest.current.platform.vibrate(HAPTIC_MS);
          return;
        }
        if (click.pointer !== "touch") {
          mouse.onMouseClick(panel, index, click);
          return;
        }
        // A finger taps the rest of the row: open it, also while items are selected.
        const outcome = tapRow(folder, rows, index);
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
        const location = activeFolder(store.getState(), panel)?.location;
        if (location !== undefined && location !== null) downloadFile(location);
      },
    };
  };

  /** The ring at the pointer while the right button is held on a row, or `null`. */
  return { pressed, longPress, listEvents, hold: mouse.hold };
}
