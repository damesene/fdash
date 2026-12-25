import type { MenuAnchor } from "@fdash-app/ui-kit";
import {
  activeFolder,
  cursorRow,
  type MenuScope,
  menuScopeFor,
  type PanelIndex,
  type Row,
  type SelectionInfo,
  selectionInfo,
} from "@fdash-app/web-core";
import { type RefObject, useCallback, useRef, useState } from "react";
import type { ShellMenu } from "../../ui/app-shell-parts.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/**
 * The shell's menu (one at a time) and the Properties view: opening the file context menu at the
 * pointer or at the cursor row (Shift+F10), the tab menu at the pointer, and Properties for a menu
 * scope. Keeps each panel's list element to anchor the menu at the cursor row.
 */
export function useShellMenus(
  store: WorkspaceStore,
  rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>,
) {
  const [menu, setMenu] = useState<ShellMenu | null>(null);
  const [info, setInfo] = useState<SelectionInfo | null>(null);
  const lists = useRef<[HTMLElement | null, HTMLElement | null]>([null, null]);

  const openFileMenu = useCallback(
    (anchor: MenuAnchor, scope: MenuScope) => setMenu({ kind: "file", anchor, scope }),
    [],
  );

  /** Shift+F10 and the ContextMenu key: the file menu at the active panel's cursor row. */
  const openContextMenu = () => {
    const state = store.getState();
    const folder = activeFolder(state);
    if (folder === undefined) return;
    const row = cursorRow(rowsRef.current[state.activePanel], folder.cursor);
    const anchor = cursorAnchor(lists.current[state.activePanel]);
    setMenu({ kind: "file", scope: menuScopeFor(folder, row), ...(anchor === null ? {} : { anchor }) });
  };

  const openTabMenu = (anchor?: MenuAnchor) =>
    setMenu(anchor === undefined ? { kind: "tab" } : { kind: "tab", anchor });

  const openPathMenu = (anchor: MenuAnchor) => setMenu({ kind: "path", anchor });

  const showInfo = (scope: MenuScope) => {
    const state = store.getState();
    const folder = activeFolder(state);
    if (folder !== undefined) setInfo(selectionInfo(folder, rowsRef.current[state.activePanel], scope));
  };

  const listElement = (panel: PanelIndex) => (element: HTMLElement | null) => {
    lists.current[panel] = element;
  };

  return {
    menu,
    setMenu,
    info,
    setInfo,
    openFileMenu,
    openContextMenu,
    openTabMenu,
    openPathMenu,
    showInfo,
    listElement,
  };
}

/** The cursor row of a list (its active descendant), else the list itself. */
function cursorAnchor(list: HTMLElement | null): MenuAnchor | null {
  if (list === null) return null;
  const id = list.getAttribute("aria-activedescendant");
  const row = id === null ? null : list.ownerDocument.getElementById(id);
  return row ?? list;
}
