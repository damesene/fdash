import { type RefObject, type UIEvent, useCallback, useLayoutEffect, useRef } from "react";

/** Remembers how far things were scrolled that take each other's place, by their ids. */
export interface KeptScroll {
  /** What scrolls: the element, and which thing it shows. */
  readonly onScroll: (id: string) => (event: UIEvent<HTMLElement>) => void;
  /** The thing starts at its top the next time it is shown. */
  readonly forget: (id: string) => void;
  readonly of: (id: string) => number;
}

export function useKeptScroll(): KeptScroll {
  const places = useRef(new Map<string, number>());
  return {
    onScroll: (id) => (event) => {
      // Not what scrolls inside it.
      if (event.target === event.currentTarget) places.current.set(id, event.currentTarget.scrollTop);
    },
    forget: useCallback((id) => void places.current.delete(id), []),
    of: useCallback((id) => places.current.get(id) ?? 0, []),
  };
}

/** Puts what `scroller` shows where it was left, whenever it shows another thing; `id` is `null` while it is not there. */
export function useScrollPlace(
  scroller: RefObject<HTMLElement | null>,
  id: string | null,
  of: KeptScroll["of"],
): void {
  useLayoutEffect(() => {
    if (id !== null && scroller.current !== null) scroller.current.scrollTop = of(id);
  }, [scroller, id, of]);
}
