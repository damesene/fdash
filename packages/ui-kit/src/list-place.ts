import { type RefObject, useLayoutEffect, useRef } from "react";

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
  readonly viewport: RefObject<HTMLElement | null>;
  readonly place: ListPlaceOptions | undefined;
  readonly loaded: boolean;
  readonly cursorIndex: number;
  readonly height: number;
  readonly rowHeight: number;
  /** The list was scrolled here, before the browser reports it. */
  readonly onScrolled: (scrollTop: number) => void;
}): void {
  const { viewport, place, loaded, cursorIndex, height, rowHeight, onScrolled } = options;
  const id = place?.id;
  const places = place?.places;
  const content = place?.content ?? "";
  /** The place to return to once the rows are there. */
  const awaited = useRef<ListPlace | undefined>(undefined);
  /** The place as last drawn: when the list goes away, its element may have changed already. */
  const last = useRef<ListPlace | undefined>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `viewport` is a ref; only another list counts.
  useLayoutEffect(() => {
    if (id === undefined || places === undefined) return undefined;
    awaited.current = places.get(id);
    const element = viewport.current;
    if (element !== null && awaited.current === undefined) element.scrollTop = 0;
    return () => {
      if (last.current !== undefined) places.set(id, last.current);
    };
  }, [id, places]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `viewport` is a ref; `id` is another list, whose cursor may have the same index.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null || height === 0) return;
    const saved = awaited.current?.content === content ? awaited.current : undefined;
    if (saved !== undefined && !loaded) return;
    awaited.current = undefined;
    if (saved !== undefined) element.scrollTop = saved.row * rowHeight;
    if (cursorIndex >= 0 && saved?.cursorIndex !== cursorIndex) {
      const top = cursorIndex * rowHeight;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (top + rowHeight > element.scrollTop + height) element.scrollTop = top + rowHeight - height;
    }
    onScrolled(element.scrollTop);
  }, [id, content, loaded, cursorIndex, height, rowHeight, onScrolled]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return;
    last.current = awaited.current ?? { content, row: element.scrollTop / rowHeight, cursorIndex };
  });
}
