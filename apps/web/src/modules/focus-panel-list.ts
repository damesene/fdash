import { cursorIndex, type PanelIndex, type Row } from "@fdash-app/web-core";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";

/**
 * Puts the focus in a panel's list for a module (the filter input on Escape); with `firstRow` the
 * panel becomes active and its cursor goes to the first row shown (Enter or Down in the input).
 */
export function focusPanelList(
  store: WorkspaceStore,
  rows: readonly Row[],
  panel: PanelIndex,
  options: { readonly firstRow?: boolean } | undefined,
  focusList: (panel: PanelIndex) => void,
): void {
  if (options?.firstRow === true) {
    const first = rows[cursorIndex(rows, null)];
    if (store.getState().activePanel !== panel) store.dispatch({ type: "focusPanel", panel });
    if (first !== undefined) store.dispatch({ type: "setCursor", name: first.name });
  }
  focusList(panel);
}
