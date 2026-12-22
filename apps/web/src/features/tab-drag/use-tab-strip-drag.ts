import { stripTabAt, type TabStripProps } from "@fdash-app/ui-kit";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "@fdash-app/web-core";
import { useEffect, useRef } from "react";
import { useDropState } from "../drag/drop-zones.ts";
import { type TabDrag, useTabDrag } from "./tab-drag-context.ts";

/** How far a mouse moves with the button held on a tab before the tab is dragged (as files). */
const MOUSE_DRAG_PX = 6;

/**
 * The tab pressed under an event's target: anywhere in its frame, its close button too (owner
 * 2026-12-22: on a phone the shown tab's close target covers much of it, and a drag from there
 * must move the tab as from anywhere else; a tap there still closes it).
 */
function pressedTab(target: EventTarget | null): string | null {
  return target instanceof Element ? stripTabAt(target) : null;
}

const far = (dx: number, dy: number, limit: number) => Math.hypot(dx, dy) > limit;

/** A mouse or pen pressed on a tab drags it once it moved a few pixels. */
function watchMouse(element: HTMLElement, drag: () => TabDrag): () => void {
  const document = element.ownerDocument;
  const down = (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.button !== 0 || !event.isPrimary) return;
    const tabId = pressedTab(event.target);
    if (tabId === null) return;
    let started = false;
    const move = (next: PointerEvent) => {
      if (!started && !far(next.clientX - event.clientX, next.clientY - event.clientY, MOUSE_DRAG_PX)) return;
      if (!started) drag().begin(tabId, "mouse");
      started = true;
      drag().move(next.clientX, next.clientY, next.ctrlKey);
    };
    const stop = (end: PointerEvent) => {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", stop, true);
      document.removeEventListener("pointercancel", stop, true);
      if (!started) return;
      if (end.type === "pointerup") drag().end(end.clientX, end.clientY, end.ctrlKey);
      else drag().cancel();
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", stop, true);
    document.addEventListener("pointercancel", stop, true);
  };
  element.addEventListener("pointerdown", down);
  return () => element.removeEventListener("pointerdown", down);
}

/**
 * A finger held on a tab for a long-press (which opens the tab menu, as before) and then moved
 * drags it; the strip does not scroll from then on. Moving earlier scrolls the strip as usual.
 */
function watchFinger(element: HTMLElement, drag: () => TabDrag): () => void {
  let press: { tabId: string; x: number; y: number; time: number } | null = null;
  let started = false;
  let last = { x: 0, y: 0 };
  const start = (event: TouchEvent) => {
    const touch = event.touches[0];
    const tabId = pressedTab(event.target);
    if (event.touches.length !== 1 || touch === undefined || tabId === null) {
      if (started) drag().cancel();
      press = null;
      started = false;
      return;
    }
    press = { tabId, x: touch.clientX, y: touch.clientY, time: event.timeStamp };
  };
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (press === null || touch === undefined) return;
    last = { x: touch.clientX, y: touch.clientY };
    const moved = far(touch.clientX - press.x, touch.clientY - press.y, LONG_PRESS_SLOP_PX);
    if (!started && event.timeStamp - press.time < LONG_PRESS_MS) {
      // Moving before the long-press scrolls the strip: no drag.
      if (moved) press = null;
      return;
    }
    // After the long-press the finger is the drag's: the strip must not scroll.
    if (event.cancelable) event.preventDefault();
    if (!started && !moved) return;
    if (!started) drag().begin(press.tabId, "touch");
    started = true;
    drag().move(touch.clientX, touch.clientY, false);
  };
  const end = () => {
    if (started) drag().end(last.x, last.y, false);
    press = null;
    started = false;
  };
  const cancel = () => {
    if (started) drag().cancel();
    press = null;
    started = false;
  };
  element.addEventListener("touchstart", start, { passive: true });
  element.addEventListener("touchmove", move, { passive: false });
  element.addEventListener("touchend", end);
  element.addEventListener("touchcancel", cancel);
  return () => {
    element.removeEventListener("touchstart", start);
    element.removeEventListener("touchmove", move);
    element.removeEventListener("touchend", end);
    element.removeEventListener("touchcancel", cancel);
  };
}

/**
 * A tab strip's part in dragging tabs (owner decision 2026-12-22): it registers the strip as a
 * place a tab can be dropped (`key` names it), turns presses on its tabs into a tab drag, and gives
 * the `TabStrip` what to draw: the insertion marker, the dragged tab, and scrolling at its ends
 * while a tab or files are dragged.
 */
export function useTabStripDrag(
  key: string,
  element: HTMLElement | null,
): Pick<TabStripProps, "insertion" | "draggedTabId" | "edgeScroll"> {
  const drag = useTabDrag();
  const { dragging } = useDropState();
  const latest = useRef(drag);
  latest.current = drag;

  useEffect(() => {
    if (element === null) return undefined;
    const current = () => latest.current;
    current().strip(key, element);
    const stopMouse = watchMouse(element, current);
    const stopFinger = watchFinger(element, current);
    // The strip scrolling under a resting pointer (at its ends) changes the slot under it.
    const scrolled = () => current().refresh();
    element.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => {
      current().strip(key, null);
      stopMouse();
      stopFinger();
      element.removeEventListener("scroll", scrolled, { capture: true });
    };
  }, [key, element]);

  return {
    insertion: drag.insertion,
    draggedTabId: drag.draggedTabId,
    edgeScroll: dragging || drag.draggedTabId !== null,
  };
}
