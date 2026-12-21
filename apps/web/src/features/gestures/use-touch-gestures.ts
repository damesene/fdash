import {
  endGesture,
  type GestureEnd,
  type GestureState,
  LONG_PRESS_MS,
  moveGesture,
  type PointerSample,
  type PullProgress,
  pullProgress,
  startGesture,
  tickGesture,
} from "@fdash/web-core";
import { useEffect, useRef } from "react";

export interface TouchGestureHandlers {
  /** Width of the viewport in CSS pixels (the right edge's exclusion). */
  readonly viewportWidth: () => number;
  /** Whether the list under the finger is scrolled to its top (pull to refresh). */
  readonly listAtTop?: () => boolean;
  /** Whether a horizontal movement may page between tabs now (not in selection mode). */
  readonly canSwipe?: () => boolean;
  /** The finger was held still long enough (450 ms). */
  readonly onLongPress?: () => void;
  /**
   * A horizontal swipe moved by `dx` pixels since it began; `fromLeftEdge`: it started within
   * `LEFT_EDGE_SWIPE_PX` of the left screen edge (it pages to "Bookmarks", web-core `edgeStandIn`).
   */
  readonly onSwipeMove?: (dx: number, fromLeftEdge: boolean) => void;
  /** A horizontal swipe ended (`dx` in pixels, `velocity` in pixels per millisecond). */
  readonly onSwipeEnd?: (dx: number, velocity: number) => void;
  /** Pull to refresh moved: where the spinner is and whether releasing refreshes; `null`: no pull. */
  readonly onPull?: (pull: PullProgress | null) => void;
  readonly onRefresh?: () => void;
  /** The gesture ended (also when it was ignored); `end` says what it was. */
  readonly onEnd?: (end: GestureEnd) => void;
}

/**
 * Feeds the web-core gesture tracker (brief 11.7 items 3, 4, 5 and 10) with the finger's
 * positions on `element`. Touch events are used for fingers, not pointer events: once the browser
 * scrolls a list vertically it sends `pointercancel` and no more pointer moves, but touch moves keep
 * coming, and pull to refresh needs them. Horizontal paging is the app's own (the pager allows
 * only vertical panning), so the direction lock decides it before anything moves sideways.
 */
export function useTouchGestures(element: HTMLElement | null, handlers: TouchGestureHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (element === null) return undefined;
    let state: GestureState | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let swiping = false;
    let pull: PullProgress | null = null;
    let last = { x: 0, time: 0 };
    let velocity = 0;

    const sample = (touch: Touch, time: number): PointerSample => ({
      pointerType: "touch",
      x: touch.clientX,
      y: touch.clientY,
      time,
      viewportWidth: latest.current.viewportWidth(),
    });
    const setPull = (next: typeof pull) => {
      if (next === pull || (next !== null && pull !== null && next.offset === pull.offset)) return;
      pull = next;
      latest.current.onPull?.(next);
    };
    let inSidewaysScroller = false;
    const reset = () => {
      clearTimeout(timer);
      state = null;
      swiping = false;
      setPull(null);
    };

    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch === undefined) {
        // A second finger (a pinch, a stray touch) ends the running gesture the way a cancelled
        // touch does, so a swipe snaps back instead of leaving the pages between two.
        if (state !== null) cancel();
        else reset();
        return;
      }
      inSidewaysScroller = scrollsSideways(event.target, element);
      const now = event.timeStamp;
      state = startGesture(sample(touch, now), { listAtTop: latest.current.listAtTop?.() ?? false });
      last = { x: touch.clientX, time: now };
      velocity = 0;
      if (state.phase === "edgeExcluded") return;
      timer = setTimeout(() => {
        if (state === null) return;
        const before = state.phase;
        state = tickGesture(state, now + LONG_PRESS_MS);
        if (before !== "longPress" && state.phase === "longPress") latest.current.onLongPress?.();
      }, LONG_PRESS_MS);
    };

    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (state === null || touch === undefined) return;
      const before = state.phase;
      state = moveGesture(state, sample(touch, event.timeStamp));
      if (state.moved) clearTimeout(timer);
      if (before !== "longPress" && state.phase === "longPress") latest.current.onLongPress?.();
      const elapsed = event.timeStamp - last.time;
      if (elapsed > 0) velocity = (touch.clientX - last.x) / elapsed;
      last = { x: touch.clientX, time: event.timeStamp };
      if (state.phase === "horizontal") {
        // A row that scrolls sideways itself (long breadcrumbs) keeps the finger; it never pages.
        if (!swiping && !inSidewaysScroller) swiping = latest.current.canSwipe?.() ?? false;
        if (swiping) latest.current.onSwipeMove?.(state.dx, state.fromLeftEdge);
      }
      setPull(pullProgress(state));
    };

    const end = () => {
      if (state === null) return;
      const ended = state;
      const kind = endGesture(ended);
      const wasSwiping = swiping;
      reset();
      if (kind === "swipe" && wasSwiping) latest.current.onSwipeEnd?.(ended.dx, velocity);
      if (kind === "refresh") latest.current.onRefresh?.();
      latest.current.onEnd?.(kind);
    };

    const cancel = () => {
      const wasSwiping = swiping;
      reset();
      if (wasSwiping) latest.current.onSwipeEnd?.(0, 0);
      latest.current.onEnd?.("ignored");
    };

    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: true });
    element.addEventListener("touchend", end);
    element.addEventListener("touchcancel", cancel);
    return () => {
      reset();
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", cancel);
    };
  }, [element]);
}

/**
 * Whether the touch starts inside an element below `root` that can scroll sideways now (content
 * wider than it, `overflow-x` auto or scroll): that element pans with the finger instead.
 */
function scrollsSideways(target: EventTarget | null, root: HTMLElement): boolean {
  for (
    let node = target instanceof Element ? target : null;
    node !== null && node !== root;
    node = node.parentElement
  ) {
    if (node.scrollWidth <= node.clientWidth + 1) continue;
    const { overflowX } = getComputedStyle(node);
    if (overflowX === "auto" || overflowX === "scroll") return true;
  }
  return false;
}
