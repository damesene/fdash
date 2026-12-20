import { type RefObject, useLayoutEffect, useRef } from "react";

/** Pixels a mouse must move with the button down before the press becomes a drag. */
const DRAG_SLOP_PX = 4;

/**
 * A row that scrolls sideways when its content is wider than it (the breadcrumbs): a finger scrolls
 * it natively, a mouse by dragging or with the wheel. A drag never also clicks the crumb it started
 * on. Whenever `revealKey` changes the row scrolls its current item (`aria-current`) into view,
 * at the row's end when it does not fit, so the deepest folders around it show.
 */
export function useDragScroll(element: RefObject<HTMLElement | null>, revealKey: string) {
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const row = element.current;
    // `revealKey` names what is shown; scrolling to the end again is the point of the effect.
    if (row === null || revealKey === "") return;
    const item = row.querySelector("[aria-current]");
    if (item === null) {
      row.scrollLeft = row.scrollWidth;
      return;
    }
    const box = item.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    if (box.right > frame.right) row.scrollLeft += box.right - frame.right;
    else if (box.left < frame.left) row.scrollLeft -= frame.left - box.left;
  }, [element, revealKey]);

  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const state = drag.current;
      if (state === null) return;
      const dx = event.clientX - state.x;
      if (!state.moved && Math.abs(dx) < DRAG_SLOP_PX) return;
      if (!state.moved) event.currentTarget.setPointerCapture(event.pointerId);
      state.moved = true;
      event.currentTarget.scrollLeft = state.left - dx;
    },
    onPointerUp: () => {
      // The click that follows a drag is swallowed in `onClickCapture`; forget the press after it.
      setTimeout(() => {
        drag.current = null;
      }, 0);
    },
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
      if (drag.current?.moved !== true) return;
      event.preventDefault();
      event.stopPropagation();
    },
    onWheel: (event: React.WheelEvent<HTMLElement>) => {
      // A vertical wheel moves the row sideways; the row itself never scrolls vertically.
      if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
    },
  };
}
