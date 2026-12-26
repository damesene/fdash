import { type RefObject, useLayoutEffect, useState } from "react";

/** Rows rendered above and below the visible part. */
const OVERSCAN = 10;
/** Rows rendered when the viewport has no measured height yet (tests, first paint). */
const FALLBACK_VISIBLE = 40;

export interface RowWindow {
  readonly scrollTop: number;
  readonly setScrollTop: (scrollTop: number) => void;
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
  const [scrollTop, setScrollTop] = useState(0);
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
  const pageRows = height > 0 ? Math.max(1, Math.floor(height / rowHeight)) : FALLBACK_VISIBLE;
  const first = Math.max(0, Math.min(count, Math.floor(scrollTop / rowHeight)) - OVERSCAN);
  const last = Math.min(count, first + pageRows + 2 * OVERSCAN);
  const rendered: number[] = [];
  const hasCursor = cursorIndex >= 0 && cursorIndex < count;
  if (hasCursor && cursorIndex < first) rendered.push(cursorIndex);
  for (let index = first; index < last; index += 1) rendered.push(index);
  if (hasCursor && cursorIndex >= last) rendered.push(cursorIndex);
  return { scrollTop, setScrollTop, height, pageRows, first, last, rendered };
}
