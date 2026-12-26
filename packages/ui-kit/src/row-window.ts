import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { AT_START, RowScroll } from "./row-scroll.ts";
import type { ScrollPosition } from "./scroll-scale.ts";
import { useMostDrawn } from "./use-most-drawn.ts";

/** Rows rendered above and below the visible part. */
const OVERSCAN = 10;
/** Rows rendered when the viewport has no measured height yet (tests, first paint). */
const FALLBACK_VISIBLE = 40;

export interface RowWindow {
  /** The pixels of rows above the view, as drawn now. */
  readonly offset: number;
  readonly scroll: RowScroll;
  /** For the scrolling element. */
  readonly onScroll: () => void;
  readonly onScrollEnd: () => void;
  /** The height to draw for all rows, and where in it a row goes. */
  readonly listHeight: number;
  readonly topOf: (index: number) => number;
  /** The list is higher than a browser can draw: rows may lie outside {@link listHeight}, which has to clip them. */
  readonly isScaled: boolean;
  readonly height: number;
  /** Rows visible at once. */
  readonly pageRows: number;
  /** The rows to draw: from `first` up to `last`. */
  readonly first: number;
  readonly last: number;
  /** Those with the cursor's row, which is always drawn, so `aria-activedescendant` never names a missing element. */
  readonly rendered: readonly number[];
}

/** Which rows of a long list of equal rows to draw; the file list and the record table share it. */
export function useRowWindow(options: {
  readonly viewport: RefObject<HTMLElement | null>;
  readonly rowHeight: number;
  readonly count: number;
  readonly cursorIndex: number;
}): RowWindow {
  const { viewport, rowHeight, count, cursorIndex } = options;
  const [position, setPosition] = useState<ScrollPosition>(AT_START);
  const [scroll] = useState(() => new RowScroll(viewport, setPosition));
  const { offset } = position;
  const [height, setHeight] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `viewport` is a ref.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const measure = () => setHeight(element.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `viewport` is a ref.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const byHand = () => scroll.startedBy("hand");
    // A finger is a pointer, too, and its touch comes after it; a press on the scrollbar is only a pointer.
    const byPointer = () => scroll.startedBy("pointer");
    element.addEventListener("wheel", byHand, { passive: true });
    element.addEventListener("touchstart", byHand, { passive: true });
    element.addEventListener("pointerdown", byPointer);
    return () => {
      element.removeEventListener("wheel", byHand);
      element.removeEventListener("touchstart", byHand);
      element.removeEventListener("pointerdown", byPointer);
    };
  }, [scroll]);
  const full = count * rowHeight;
  const listHeight = Math.min(full, useMostDrawn());
  // Before anything else reads or moves the list.
  useLayoutEffect(() => scroll.resize(count, rowHeight, listHeight), [scroll, count, rowHeight, listHeight]);
  useLayoutEffect(() => scroll.drawn(position), [scroll, position]);
  const pageRows = height > 0 ? Math.max(1, Math.floor(height / rowHeight)) : FALLBACK_VISIBLE;
  const first = Math.max(0, Math.min(count, Math.floor(offset / rowHeight)) - OVERSCAN);
  const last = Math.min(count, first + pageRows + 2 * OVERSCAN);
  const rendered: number[] = [];
  const hasCursor = cursorIndex >= 0 && cursorIndex < count;
  if (hasCursor && cursorIndex < first) rendered.push(cursorIndex);
  for (let index = first; index < last; index += 1) rendered.push(index);
  if (hasCursor && cursorIndex >= last) rendered.push(cursorIndex);
  // Scrolling moves the rows by itself; only what the thumb left out is added.
  const shift = offset - position.top;
  return {
    offset,
    scroll,
    onScroll: () => scroll.scrolled(),
    onScrollEnd: () => scroll.ended(),
    listHeight,
    topOf: (index) => index * rowHeight - shift,
    isScaled: listHeight < full,
    height,
    pageRows,
    first,
    last,
    rendered,
  };
}
