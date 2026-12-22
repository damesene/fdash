import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { edgeScrollStep } from "./edge-scroll.ts";

/** Which ends of a scrolling strip hide tabs, and whether any are hidden at all. */
export interface StripOverflow {
  readonly overflow: boolean;
  readonly start: boolean;
  readonly end: boolean;
}

const NONE: StripOverflow = { overflow: false, start: false, end: false };

/** Pixels of a wheel step in line or page mode (a mouse wheel reports lines in some browsers). */
const LINE_PX = 16;

function measure(list: HTMLElement): StripOverflow {
  const hidden = list.scrollWidth - list.clientWidth;
  if (hidden <= 1) return NONE;
  return { overflow: true, start: list.scrollLeft > 1, end: list.scrollLeft < hidden - 1 };
}

/** The fade's width at a strip's ends (`--fd-tab-fade-width`, in px): a tab scrolled in clears it. */
function fadeWidth(list: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(list).getPropertyValue("--fd-tab-fade-width"));
  return Number.isFinite(value) ? value : 0;
}

/** Scrolls the list so the active tab's frame shows whole, clear of the fades. */
function revealActive(list: HTMLElement): void {
  const tab = list.querySelector('[role="tab"][aria-selected="true"]');
  const frame = tab?.parentElement;
  if (frame === null || frame === undefined || list.scrollWidth <= list.clientWidth) return;
  const box = list.getBoundingClientRect();
  const own = frame.getBoundingClientRect();
  const margin = fadeWidth(list);
  if (own.left < box.left + margin) list.scrollLeft -= box.left + margin - own.left;
  else if (own.right > box.right - margin) list.scrollLeft += own.right - (box.right - margin);
}

/**
 * The scrolling of a tab strip whose tabs do not all fit (owner decision 2026-12-22): it reports
 * which ends hide tabs (the fades, the All tabs button); it scrolls the active tab into view
 * whenever it or the tabs change (`tabsKey`); a vertical mouse wheel scrolls it sideways; and while
 * `edgeScroll` (something is dragged), a pointer or finger resting near its left or right end
 * scrolls it, so a drop place off screen can be reached.
 */
export function useStripScroll(
  list: HTMLElement | null,
  activeTabId: string,
  tabsKey: string,
  edgeScroll: boolean,
): StripOverflow {
  const [overflow, setOverflow] = useState<StripOverflow>(NONE);
  const latest = useRef(overflow);
  latest.current = overflow;

  useEffect(() => {
    if (list === null) return undefined;
    const update = () => {
      const now = measure(list);
      const before = latest.current;
      if (now.overflow !== before.overflow || now.start !== before.start || now.end !== before.end) {
        latest.current = now;
        setOverflow(now);
      }
    };
    update();
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || list.scrollWidth <= list.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === 0 ? 1 : event.deltaMode === 1 ? LINE_PX : list.clientWidth;
      list.scrollLeft += event.deltaY * unit;
    };
    list.addEventListener("scroll", update, { passive: true });
    list.addEventListener("wheel", wheel, { passive: false });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(list);
    return () => {
      list.removeEventListener("scroll", update);
      list.removeEventListener("wheel", wheel);
      observer?.disconnect();
    };
  }, [list]);

  // The active tab shows after a switch, a move, an open or a close.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the active tab and the tabs are triggers; the DOM is read
  useLayoutEffect(() => {
    if (list === null) return;
    revealActive(list);
    const now = measure(list);
    latest.current = now;
    setOverflow((before) =>
      before.overflow === now.overflow && before.start === now.start && before.end === now.end ? before : now,
    );
  }, [list, activeTabId, tabsKey]);

  useEffect(() => {
    if (list === null || !edgeScroll) return undefined;
    const document = list.ownerDocument;
    const view = document.defaultView;
    if (view === null) return undefined;
    let point: { x: number; y: number } | null = null;
    const pointer = (event: PointerEvent | DragEvent) => {
      point = { x: event.clientX, y: event.clientY };
    };
    const touch = (event: TouchEvent) => {
      const finger = event.touches[0];
      if (finger !== undefined) point = { x: finger.clientX, y: finger.clientY };
    };
    let frame = 0;
    const tick = () => {
      const box = list.getBoundingClientRect();
      if (point !== null && point.y >= box.top && point.y <= box.bottom) {
        const inside = point.x >= box.left && point.x <= box.right;
        const step = inside ? edgeScrollStep(point.x, box.left, box.right) : 0;
        if (step !== 0) list.scrollLeft += step;
      }
      frame = view.requestAnimationFrame(tick);
    };
    const options = { capture: true, passive: true } as const;
    document.addEventListener("pointermove", pointer, options);
    document.addEventListener("dragover", pointer, options);
    document.addEventListener("touchmove", touch, options);
    frame = view.requestAnimationFrame(tick);
    return () => {
      view.cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", pointer, options);
      document.removeEventListener("dragover", pointer, options);
      document.removeEventListener("touchmove", touch, options);
    };
  }, [list, edgeScroll]);

  return overflow;
}
