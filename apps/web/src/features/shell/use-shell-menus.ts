import type { MenuAnchor } from "@fdash/ui-kit";
import {
  activeTab,
  cursorRow,
  type MenuScope,
  menuScopeFor,
  type PanelIndex,
  type Row,
  type SelectionInfo,
  selectionInfo,
} from "@fdash/web-core";
import { type RefObject, useCallback, useRef, useState } from "react";
import type { ShellMenu } from "../../ui/app-shell-parts.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/**
 * The shell's menu (one at a time) and the Properties view: opening the file context menu at the
 * pointer or at the cursor row (Shift+F10), the tab menu at the pointer, a panel's bookmark
 * hotlist at its star, and Properties for a menu scope. Keeps each panel's list element to anchor
 * the menu at the cursor row, and each panel's star to anchor the hotlist opened with Ctrl+D.
 */
export function useShellMenus(
  store: WorkspaceStore,
  rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>,
) {
  const [menu, setMenu] = useState<ShellMenu | null>(null);
  const [info, setInfo] = useState<SelectionInfo | null>(null);
  const lists = useRef<[HTMLElement | null, HTMLElement | null]>([null, null]);
  const stars = useRef<[HTMLElement | null, HTMLElement | null]>([null, null]);

  const openFileMenu = useCallback(
    (anchor: MenuAnchor, scope: MenuScope) => setMenu({ kind: "file", anchor, scope }),
    [],
  );

  /** Shift+F10 and the ContextMenu key: the file menu at the active panel's cursor row. */
  const openContextMenu = () => {
    const state = store.getState();
    const tab = activeTab(state);
    const row = cursorRow(rowsRef.current[state.activePanel], tab.cursor);
    const anchor = cursorAnchor(lists.current[state.activePanel]);
    setMenu({ kind: "file", scope: menuScopeFor(tab, row), ...(anchor === null ? {} : { anchor }) });
  };

  const openTabMenu = (anchor?: MenuAnchor) =>
    setMenu(anchor === undefined ? { kind: "tab" } : { kind: "tab", anchor });

  const openPathMenu = (anchor: MenuAnchor) => setMenu({ kind: "path", anchor });

  /**
   * The bookmark hotlist of a panel (its star clicked, `anchor`), or of the active panel at its
   * star (Ctrl+D). The panel becomes the active one: the hotlist acts on its active tab.
   */
  const openHotlist = (panel?: PanelIndex, anchor?: MenuAnchor) => {
    if (panel !== undefined) store.dispatch({ type: "focusPanel", panel });
    const at = anchor ?? stars.current[store.getState().activePanel] ?? undefined;
    setMenu(at === undefined ? { kind: "hotlist" } : { kind: "hotlist", anchor: at });
  };

  const showInfo = (scope: MenuScope) => {
    const state = store.getState();
    setInfo(selectionInfo(activeTab(state), rowsRef.current[state.activePanel], scope));
  };

  const listElement = (panel: PanelIndex) => (element: HTMLElement | null) => {
    lists.current[panel] = element;
  };

  const starElement = (panel: PanelIndex) => (element: HTMLElement | null) => {
    stars.current[panel] = element;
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
    openHotlist,
    showInfo,
    listElement,
    starElement,
  };
}

/** The cursor row of a list (its active descendant), else the list itself. */
function cursorAnchor(list: HTMLElement | null): MenuAnchor | null {
  if (list === null) return null;
  const id = list.getAttribute("aria-activedescendant");
  const row = id === null ? null : list.ownerDocument.getElementById(id);
  return row ?? list;
}
