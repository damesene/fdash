import { type RefObject, useLayoutEffect } from "react";
import type { ListPlaceOptions } from "./list-place.ts";

/** Keeps where an area of parts was scrolled to, as `useListPlace` does for a list: its place counts pixels. */
export function useScrollPlace(
  area: RefObject<HTMLElement | null>,
  place: ListPlaceOptions | undefined,
): void {
  const { id, content, places } = place ?? {};
  // biome-ignore lint/correctness/useExhaustiveDependencies: `area` is a ref.
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null || id === undefined || content === undefined || places === undefined)
      return undefined;
    const known = places.get(id);
    if (known?.content === content) element.scrollTop = known.row;
    const keep = () => places.set(id, { content, row: element.scrollTop, cursorIndex: 0 });
    element.addEventListener("scroll", keep, { passive: true });
    return () => element.removeEventListener("scroll", keep);
  }, [id, content, places]);
}
