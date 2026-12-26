import { useLayoutEffect, useRef } from "react";
import type { RowScroll } from "./row-scroll.ts";

/** Where a list was scrolled to. */
export interface ListPlace {
  /** What it showed ({@link ListPlaceOptions.content}). */
  readonly content: string;
  /** The row at its top, with the hidden part of it as a fraction: row heights differ between layouts. */
  readonly row: number;
  readonly cursorIndex: number;
}

/** Keeps the places of lists that are not shown now; the app holds it. */
export interface ListPlaces {
  get(id: string): ListPlace | undefined;
  set(id: string, place: ListPlace): void;
}

export interface ListPlaceOptions {
  /** Which list is shown (a tab); one component may show several in turn. */
  readonly id: string;
  /** What it shows (its folder): a place counts only for the same. */
  readonly content: string;
  readonly places: ListPlaces;
}

/**
 * Keeps the cursor row in view, and with `place` brings a list that is shown again back to where it
 * was, also when it was drawn by another component meanwhile. A cursor that has not moved since stays
 * where it is, even out of view; one that has comes into view.
 */
export function useListPlace(options: {
  readonly scroll: RowScroll;
  readonly place: ListPlaceOptions | undefined;
  readonly loaded: boolean;
  readonly cursorIndex: number;
  readonly height: number;
  readonly rowHeight: number;
}): void {
  const { scroll, place, loaded, cursorIndex, height, rowHeight } = options;
  const id = place?.id;
  const places = place?.places;
  const content = place?.content ?? "";
  /** The place to return to once the rows are there. */
  const awaited = useRef<ListPlace | undefined>(undefined);
  /** The place as last drawn: when the list goes away, its element may have changed already. */
  const last = useRef<ListPlace | undefined>(undefined);
  const drawnRowHeight = useRef(rowHeight);

  useLayoutEffect(() => {
    if (id === undefined || places === undefined) return undefined;
    awaited.current = places.get(id);
    if (awaited.current === undefined) scroll.moveTo(0);
    return () => {
      if (last.current !== undefined) places.set(id, last.current);
    };
  }, [id, places, scroll]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `id` is another list, whose cursor may have the same index.
  useLayoutEffect(() => {
    const heightBefore = drawnRowHeight.current;
    drawnRowHeight.current = rowHeight;
    if (height === 0) return;
    const saved = awaited.current?.content === content ? awaited.current : undefined;
    if (saved !== undefined && !loaded) return;
    awaited.current = undefined;
    let offset = saved === undefined ? scroll.offset() : saved.row * rowHeight;
    // Rows of another height: a cursor that was out of view before stays there.
    const firstRow = Math.floor(offset / rowHeight);
    const wasInView = cursorIndex >= firstRow && cursorIndex < offset / rowHeight + height / heightBefore;
    const isLeft = saved?.cursorIndex === cursorIndex || (heightBefore !== rowHeight && !wasInView);
    if (cursorIndex >= 0 && !isLeft) {
      const top = cursorIndex * rowHeight;
      offset = Math.min(offset, top);
      offset = Math.max(offset, top + rowHeight - height);
    }
    scroll.moveTo(offset);
  }, [id, content, loaded, cursorIndex, height, rowHeight, scroll]);

  useLayoutEffect(() => {
    last.current = awaited.current ?? { content, row: scroll.offset() / rowHeight, cursorIndex };
  });
}
