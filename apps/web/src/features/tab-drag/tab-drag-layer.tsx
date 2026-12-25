import { stripDropBox, stripGeometry, useDragCursor } from "@fdash-app/ui-kit";
import {
  insertionMarker,
  type TabDropOutcome,
  type TabPlacement,
  type TabSlot,
  tabDropOutcome,
  tabSlotAt,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { DragEnvironment } from "../drag/drag-environment.ts";
import { useFrameCover } from "../frames/frame-desk-context.ts";
import { type TabDrag, TabDragContext, type TabDragPointer } from "./tab-drag-context.ts";

export interface TabDragLayerProps {
  readonly workspace: WorkspaceState;
  /** Escape during a drag; without it (component tests) only the gestures end a drag. */
  readonly environment?: DragEnvironment | undefined;
  /** A tab was dropped at a slot: move or copy it there (web-core `placeTab`). */
  readonly onDrop: (placement: TabPlacement) => void;
  /** A finger's tab drag began after a long-press: the tab menu the long-press opened closes. */
  readonly onTouchDragStart: () => void;
  readonly children: ReactNode;
}

interface Running {
  readonly tabId: string;
  readonly at: { readonly x: number; readonly y: number; readonly copy: boolean } | null;
  readonly pointer: TabDragPointer;
  readonly slot: TabSlot | null;
  readonly outcome: TabDropOutcome | null;
}

/**
 * Dragging a tab (owner decision 2026-12-22): within its strip to reorder it, onto the other
 * panel's strip to move it there, with Ctrl to copy it instead; Escape cancels. A tab drag is told
 * from a drag of files by what is pressed (a tab, not a row), so file drops on tabs keep working.
 * Strips report the gesture (`useTabStripDrag`); this layer finds the strip under the pointer (by
 * the registered strips' boxes), asks
 * web-core for the slot and what a drop there does (`tabSlotAt`, `tabDropOutcome`), and draws the
 * insertion marker through the strips. Only tab strips take a tab: the file lists do not.
 */
export function TabDragLayer(props: TabDragLayerProps) {
  const [running, setRunning] = useState<Running | null>(null);
  const live = useRef(running);
  live.current = running;
  const latest = useRef(props);
  latest.current = props;
  const [strips] = useState(() => new Map<string, HTMLElement>());

  const environment = props.environment;
  const dragging = running !== null;
  const actions = useRef<TabDrag | null>(null);
  useEffect(() => {
    if (!dragging || environment === undefined) return undefined;
    return environment.watchKeys({
      shift: () => undefined,
      // Ctrl pressed or released without moving the pointer switches between move and copy.
      ctrl: (down) => {
        const at = live.current?.at;
        if (at !== null && at !== undefined && at.copy !== down) actions.current?.move(at.x, at.y, down);
      },
      escape: () => actions.current?.cancel(),
    });
  }, [dragging, environment]);
  // A mouse drag shows the closed hand on the whole app, the copy cursor with Ctrl held.
  const copying = running?.at?.copy === true;
  // A page under the pointer would keep the drag's moves for itself.
  useFrameCover(running === null ? null : "pointer");
  useDragCursor(running?.pointer === "mouse" ? (copying ? "copy" : "grabbing") : null);

  const value = useMemo((): TabDrag => {
    // By the strips' boxes, not the element at the point: the menu a finger's long-press opened
    // may still cover the page while it closes. A strip takes a tab anywhere in its drop region
    // (the header's column above its panel, `STRIP_DROP_REGION_MARK`): past its last tab it goes
    // to the end, before its first to the start.
    const slotAt = (x: number, y: number): TabSlot | null => {
      for (const element of strips.values()) {
        const box = stripDropBox(element);
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
        const geometry = stripGeometry(element);
        return tabSlotAt(latest.current.workspace, geometry.tabs, geometry.separator, x);
      }
      return null;
    };
    const point = (x: number, y: number, copy: boolean): Running | null => {
      const now = live.current;
      if (now === null) return null;
      const slot = slotAt(x, y);
      const outcome = slot === null ? null : tabDropOutcome(latest.current.workspace, now.tabId, slot, copy);
      return { ...now, at: { x, y, copy }, slot, outcome };
    };
    const insertion =
      running?.slot !== null &&
      running?.slot !== undefined &&
      running.outcome !== null &&
      isPlaced(running.outcome)
        ? insertionMarker(props.workspace, running.slot)
        : null;
    return {
      draggedTabId: running?.tabId ?? null,
      insertion,
      strip: (key, element) => {
        if (element === null) strips.delete(key);
        else strips.set(key, element);
      },
      begin: (tabId, pointer) => {
        const next = { tabId, pointer, at: null, slot: null, outcome: null };
        live.current = next;
        setRunning(next);
        if (pointer === "touch") latest.current.onTouchDragStart();
      },
      move: (x, y, copy) => {
        const next = point(x, y, copy);
        live.current = next;
        if (next !== null) setRunning(next);
      },
      end: (x, y, copy) => {
        const last = point(x, y, copy);
        live.current = null;
        setRunning(null);
        if (last?.slot !== null && last?.slot !== undefined && last.outcome?.kind !== "none") {
          latest.current.onDrop({ tabId: last.tabId, slot: last.slot, copy });
        }
      },
      refresh: () => {
        const at = live.current?.at;
        if (at === null || at === undefined) return;
        const next = point(at.x, at.y, at.copy);
        live.current = next;
        if (next !== null) setRunning(next);
      },
      cancel: () => {
        live.current = null;
        setRunning(null);
      },
    };
  }, [running, props.workspace, strips]);

  actions.current = value;
  return <TabDragContext.Provider value={value}>{props.children}</TabDragContext.Provider>;
}

const isPlaced = (outcome: TabDropOutcome) => outcome.kind === "move" || outcome.kind === "copy";
