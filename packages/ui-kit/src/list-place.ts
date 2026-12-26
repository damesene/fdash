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

/** What the list was when its place was last looked after. */
interface Drawn {
  readonly id: string | undefined;
  readonly content: string;
  readonly loaded: boolean;
  readonly cursorIndex: number;
  readonly cursorAsked: number;
  readonly height: number;
  readonly rowHeight: number;
}

/**
 * Keeps the cursor row in view, and with `place` brings a list that is shown again back to where it
 * was, also when it was drawn by another component meanwhile. A cursor that has not moved since stays
 * where it is, even out of view; one that has, or that a key asked for (`cursorAsked` is another number), comes into view. So a list that only gets another height (a
 * bar appears, the window or the rows change their size) follows its cursor only when that was in view.
 */
export function useListPlace(options: {
  readonly scroll: RowScroll;
  readonly place: ListPlaceOptions | undefined;
  readonly loaded: boolean;
  readonly cursorIndex: number;
  readonly cursorAsked: number;
  readonly height: number;
  readonly rowHeight: number;
}): void {
  const { scroll, place, loaded, cursorIndex, cursorAsked, height, rowHeight } = options;
  const id = place?.id;
  const places = place?.places;
  const content = place?.content ?? "";
  /** The place to return to once the rows are there. */
  const awaited = useRef<ListPlace | undefined>(undefined);
  const drawn = useRef<Drawn | undefined>(undefined);

  useLayoutEffect(() => {
    if (id === undefined || places === undefined) return;
    awaited.current = places.get(id);
    if (awaited.current === undefined) scroll.moveTo(0);
  }, [id, places, scroll]);

  useLayoutEffect(() => {
    if (height === 0) return;
    const saved = awaited.current?.content === content ? awaited.current : undefined;
    if (saved !== undefined && !loaded) return;
    awaited.current = undefined;
    const before = drawn.current;
    drawn.current = { id, content, loaded, cursorIndex, cursorAsked, height, rowHeight };
    let offset = saved === undefined ? scroll.offset() : saved.row * rowHeight;
    const isLeft =
      saved === undefined
        ? before !== undefined &&
          isSame(before, { id, content, loaded, cursorIndex, cursorAsked }) &&
          !wasInView(before, offset / rowHeight)
        : saved.cursorIndex === cursorIndex;
    if (cursorIndex >= 0 && !isLeft) {
      const top = cursorIndex * rowHeight;
      offset = Math.min(offset, top);
      offset = Math.max(offset, top + rowHeight - height);
    }
    scroll.moveTo(offset);
  }, [id, content, loaded, cursorIndex, cursorAsked, height, rowHeight, scroll]);

  // Every time it is drawn: when the list goes away, its element may have changed already.
  useLayoutEffect(() => {
    if (id === undefined) return;
    places?.set(id, awaited.current ?? { content, row: scroll.offset() / rowHeight, cursorIndex });
  });
}

/** The same list with the same cursor: only sizes changed. */
function isSame(before: Drawn, now: Omit<Drawn, "height" | "rowHeight">): boolean {
  return (
    before.id === now.id &&
    before.content === now.content &&
    before.loaded === now.loaded &&
    before.cursorIndex === now.cursorIndex &&
    before.cursorAsked === now.cursorAsked
  );
}

/** Whether the cursor's row, or a part of it, was in view with `row` at the top. */
function wasInView({ cursorIndex, height, rowHeight }: Drawn, row: number): boolean {
  return cursorIndex >= Math.floor(row) && cursorIndex < row + height / rowHeight;
}
