import { type ListPointerEvent, type MenuAnchor, pointAnchor, type RowClick } from "@fdash-app/ui-kit";
import {
  activeFolder,
  HOLD_INDICATOR_DELAY_MS,
  type HoldIndicator,
  holdIndicator,
  holdPending,
  holdTick,
  IDLE_POINTER,
  leftClick,
  type MenuScope,
  type MouseSettings,
  type PanelIndex,
  type PointerIntent,
  type PointerState,
  type PointerStep,
  pointerDown,
  pointerMove,
  pointerUp,
  RIGHT_HOLD_MENU_MS,
  type Row,
} from "@fdash-app/web-core";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

export interface ListMouseDeps {
  readonly store: WorkspaceStore;
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  /** The device settings "Mouse selection" and "Right button". */
  readonly mouse: MouseSettings;
  readonly run: (commandId: string) => void;
  /** Opens the file context menu at `anchor`, acting on `scope`. */
  readonly openFileMenu: (anchor: MenuAnchor, scope: MenuScope) => void;
}

/**
 * The mouse in the file lists (owner decision 2026-12-20): what the lists report goes through the
 * web-core pointer policy (`pointer-policy.ts`, mode per device setting), whose intents become
 * workspace actions, the file context menu at the pointer, or commands by id. Holds the policy's
 * state and the timers of a held right button: one shows the ring at the pointer (`hold`, web-core
 * `holdIndicator`), the other opens the menu when the hold lasted.
 */
export function useListMouse(deps: ListMouseDeps) {
  const latest = useRef(deps);
  latest.current = deps;
  const state = useRef<PointerState>(IDLE_POINTER);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [hold, setHold] = useState<HoldIndicator | null>(null);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(ringTimer.current);
    },
    [],
  );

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
    // The ring goes as soon as the press can no longer open the menu (released, dragged, opened).
    if (!holdPending(next.state)) {
      clearTimeout(ringTimer.current);
      setHold(null);
    }
    perform(panel, next.intent);
  };

  const onListPointer = (panel: PanelIndex) => (event: ListPointerEvent) => {
    const { store, rowsRef, mouse } = latest.current;
    const folder = activeFolder(store.getState(), panel);
    if (folder === undefined) return;
    const rows = rowsRef.current[panel];
    switch (event.phase) {
      case "down": {
        clearTimeout(timer.current);
        clearTimeout(ringTimer.current);
        step(panel, pointerDown(mouse, folder, rows, event));
        const pressed = state.current.right;
        if (pressed !== null) {
          ringTimer.current = setTimeout(
            () => setHold(holdIndicator(state.current, pressed.time + HOLD_INDICATOR_DELAY_MS)),
            HOLD_INDICATOR_DELAY_MS,
          );
          // The timer firing means the hold lasted; the policy checks it did not move meanwhile.
          timer.current = setTimeout(() => {
            const now = activeFolder(latest.current.store.getState(), panel);
            if (now === undefined) return;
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
        step(panel, pointerMove(state.current, folder, rows, event));
        return;
      case "up":
        clearTimeout(timer.current);
        step(panel, pointerUp(mouse.selection, state.current, folder, rows, event));
        return;
      case "cancel":
        clearTimeout(timer.current);
        step(panel, { state: IDLE_POINTER, intent: null });
        return;
    }
  };

  /** A left click on a row with a mouse or pen (fingers and the row icon have their own rules). */
  const onMouseClick = (panel: PanelIndex, index: number, click: RowClick) => {
    const { store, rowsRef, mouse } = latest.current;
    store.dispatch({ type: "focusPanel", panel });
    const folder = activeFolder(store.getState(), panel);
    if (folder === undefined) return;
    for (const action of leftClick(mouse.selection, folder, rowsRef.current[panel], index, click)) {
      store.dispatch(action);
    }
  };

  return { onListPointer, onMouseClick, hold };
}
