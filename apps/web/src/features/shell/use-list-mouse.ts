import { type ListPointerEvent, type MenuAnchor, pointAnchor, type RowClick } from "@fdash/ui-kit";
import {
  activeTab,
  holdTick,
  IDLE_POINTER,
  leftClick,
  type MenuScope,
  type MouseSelection,
  type PanelIndex,
  type PointerIntent,
  type PointerState,
  type PointerStep,
  pointerDown,
  pointerMove,
  pointerUp,
  RIGHT_HOLD_MENU_MS,
  type Row,
} from "@fdash/web-core";
import { type RefObject, useEffect, useRef } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

export interface ListMouseDeps {
  readonly store: WorkspaceStore;
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  /** The device setting "Mouse selection". */
  readonly mode: MouseSelection;
  readonly run: (commandId: string) => void;
  /** Opens the file context menu at `anchor`, acting on `scope`. */
  readonly openFileMenu: (anchor: MenuAnchor, scope: MenuScope) => void;
}

/**
 * The mouse in the file lists (owner decision 2026-12-20): what the lists report goes through the
 * web-core pointer policy (`pointer-policy.ts`, mode per device setting), whose intents become
 * workspace actions, the file context menu at the pointer, or commands by id. Holds the policy's
 * state and the timer of a held right button.
 */
export function useListMouse(deps: ListMouseDeps) {
  const latest = useRef(deps);
  latest.current = deps;
  const state = useRef<PointerState>(IDLE_POINTER);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const perform = (panel: PanelIndex, intent: PointerIntent | null) => {
    if (intent === null) return;
    const { store, run, openFileMenu } = latest.current;
    store.dispatch({ type: "focusPanel", panel });
    for (const action of intent.actions) store.dispatch(action);
    if (intent.kind === "menu") openFileMenu(pointAnchor(intent.x, intent.y), intent.scope);
    else if (intent.kind === "openInNewTab") run("entry.openInNewTab");
  };

  const step = (panel: PanelIndex, next: PointerStep) => {
    state.current = next.state;
    perform(panel, next.intent);
  };

  const onListPointer = (panel: PanelIndex) => (event: ListPointerEvent) => {
    const { store, rowsRef, mode } = latest.current;
    const tab = activeTab(store.getState(), panel);
    const rows = rowsRef.current[panel];
    switch (event.phase) {
      case "down": {
        clearTimeout(timer.current);
        step(panel, pointerDown(mode, tab, rows, event));
        const pressed = state.current.right;
        if (pressed !== null) {
          // The timer firing means the hold lasted; the policy checks it did not move meanwhile.
          timer.current = setTimeout(() => {
            const now = activeTab(latest.current.store.getState(), panel);
            step(
              panel,
              holdTick(
                state.current,
                now,
                latest.current.rowsRef.current[panel],
                pressed.time + RIGHT_HOLD_MENU_MS,
              ),
            );
          }, RIGHT_HOLD_MENU_MS);
        }
        return;
      }
      case "move":
        step(panel, pointerMove(state.current, tab, rows, event));
        return;
      case "up":
        clearTimeout(timer.current);
        step(panel, pointerUp(mode, state.current, tab, rows, event));
        return;
      case "cancel":
        clearTimeout(timer.current);
        state.current = IDLE_POINTER;
        return;
    }
  };

  /** A left click on a row with a mouse or pen (fingers and the row icon have their own rules). */
  const onMouseClick = (panel: PanelIndex, index: number, click: RowClick) => {
    const { store, rowsRef, mode } = latest.current;
    store.dispatch({ type: "focusPanel", panel });
    const tab = activeTab(store.getState(), panel);
    for (const action of leftClick(mode, tab, rowsRef.current[panel], index, click)) store.dispatch(action);
  };

  return { onListPointer, onMouseClick };
}
