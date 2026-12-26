import { useLayoutEffect, useRef } from "react";
import type { RowScroll } from "./row-scroll.ts";

/** Where a list was scrolled to. */
export interface ListPlace {
  /** What it showed ({@link ListPlaceOptions.content}). */
  readonly content: string;
  /** The row at its top, with the hidden part of it as a fraction: row heights differ between layouts. */
  readonly row: number;
  /** That row, so that it is found again when rows were added or removed above it; unknown where it was not loaded. */
  readonly topId?: string | undefined;
  readonly cursorIndex: number;
  /** The row under the cursor. */
  readonly cursorId?: string | undefined;
}

/** How far from its old place the row at the top is looked for: a reload brings a few new files, and each look costs. */
const FAR = 200;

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
  readonly cursorId: string | undefined;
  readonly cursorAsked: number;
  readonly height: number;
  readonly rowHeight: number;
}

/**
 * Keeps the cursor row in view, and with `place` brings a list that is shown again back to where it
 * was, also when it was drawn by another component meanwhile. A cursor that has not moved since stays
 * where it is, even out of view; one that has, or that a key asked for (`cursorAsked` is another number), comes into view. So a list that only gets another height (a
 * bar appears, the window or the rows change their size) follows its cursor only when that was in view. Rows that come or
 * go above the view move neither it nor a cursor out of it: the same row stays at the top, unless the list is at its start.
 */
export function useListPlace(options: {
  readonly scroll: RowScroll;
  readonly place: ListPlaceOptions | undefined;
  readonly loaded: boolean;
  /** Which row stands at an index; `undefined` where none is known. */
  readonly rowIdAt: (index: number) => string | undefined;
  readonly cursorIndex: number;
  readonly cursorAsked: number;
  readonly height: number;
  readonly rowHeight: number;
}): void {
  const { scroll, place, loaded, rowIdAt, cursorIndex, cursorAsked, height, rowHeight } = options;
  const cursorId = rowIdAt(cursorIndex);
  const latestIdAt = useRef(rowIdAt);
  latestIdAt.current = rowIdAt;
  const id = place?.id;
  const places = place?.places;
  const content = place?.content ?? "";
  /** The place to return to once the rows are there. */
  const awaited = useRef<ListPlace | undefined>(undefined);
  const drawn = useRef<Drawn | undefined>(undefined);
  /** The place at the last drawing, and of which list. */
  const last = useRef<{ readonly id: string | undefined; readonly place: ListPlace } | undefined>(undefined);

  useLayoutEffect(() => {
    if (id === undefined || places === undefined) return;
    awaited.current = places.get(id);
    if (awaited.current === undefined) scroll.moveTo(0);
  }, [id, places, scroll]);

  // Every time it is drawn, before the cursor is looked after: the rows may be others.
  useLayoutEffect(() => {
    const before = last.current;
    if (awaited.current !== undefined || before?.id !== id || before?.place.content !== content) return;
    const row = rowNow(before.place, rowIdAt);
    if (row !== before.place.row) scroll.moveTo(row * rowHeight);
  });

  useLayoutEffect(() => {
    if (height === 0) return;
    const saved = awaited.current?.content === content ? awaited.current : undefined;
    if (saved !== undefined && !loaded) return;
    awaited.current = undefined;
    const before = drawn.current;
    const now = { id, content, loaded, cursorIndex, cursorId, cursorAsked, height, rowHeight };
    drawn.current = now;
    let offset = saved === undefined ? scroll.offset() : rowNow(saved, latestIdAt.current) * rowHeight;
    const isLeft =
      saved === undefined
        ? before !== undefined && isSame(before, now) && !wasInView(before, last.current?.place.row ?? 0)
        : isSameCursor(saved, now);
    if (cursorIndex >= 0 && !isLeft) {
      const top = cursorIndex * rowHeight;
      offset = Math.min(offset, top);
      offset = Math.max(offset, top + rowHeight - height);
    }
    scroll.moveTo(offset);
  }, [id, content, loaded, cursorIndex, cursorId, cursorAsked, height, rowHeight, scroll]);

  // Every time it is drawn: when the list goes away, its element may have changed already.
  useLayoutEffect(() => {
    const row = scroll.offset() / rowHeight;
    const now = { content, row, topId: rowIdAt(Math.floor(row)), cursorIndex, cursorId };
    last.current = { id, place: now };
    if (id !== undefined) places?.set(id, awaited.current ?? now);
  });
}

/** Where the row that was at the top is now, with its hidden part. A list at its start stays there and shows what is new. */
function rowNow({ row, topId }: ListPlace, rowIdAt: (index: number) => string | undefined): number {
  const top = Math.floor(row);
  if (topId === undefined || row === 0) return row;
  for (let far = 0; far <= FAR; far += 1) {
    if (rowIdAt(top + far) === topId) return row + far;
    if (rowIdAt(top - far) === topId) return row - far;
  }
  return row;
}

/** The cursor did not move. At the same index another row is under it when its own went away. */
function isSameCursor(
  before: Pick<ListPlace, "cursorIndex" | "cursorId">,
  now: Pick<ListPlace, "cursorIndex" | "cursorId">,
): boolean {
  if (before.cursorIndex === now.cursorIndex) return true;
  return before.cursorId !== undefined && before.cursorId === now.cursorId;
}

/** The same list with the same cursor: only sizes changed, or rows around it. */
function isSame(before: Drawn, now: Drawn): boolean {
  return (
    before.id === now.id &&
    before.content === now.content &&
    before.loaded === now.loaded &&
    isSameCursor(before, now) &&
    before.cursorAsked === now.cursorAsked
  );
}

/** Whether the cursor's row, or a part of it, was in view with `row` at the top. */
function wasInView({ cursorIndex, height, rowHeight }: Drawn, row: number): boolean {
  return cursorIndex >= Math.floor(row) && cursorIndex < row + height / rowHeight;
}
