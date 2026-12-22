import { type BackEntries, INITIAL_PAGER_VIEW, type PagerView, PLACES_PAGER_VIEW } from "@fdash-app/web-core";
import { useCallback, useEffect, useState } from "react";

/** Which page the single layout's pager shows besides the tabs, and how to change it. */
export interface PagerViewState {
  readonly view: PagerView;
  readonly setView: (view: PagerView) => void;
}

/**
 * The single layout's pager view (the places page, titled "Bookmarks"), kept by the shell so the
 * `places.show` command can turn the pager to that page (owner decision 2026-12-21). The places
 * page gives way when another tab is shown (keys, the strip, an opened folder); the single layout
 * also starts on the shown tab whenever it is shown. While the page is shown it holds a back entry
 * (`backEntries`, the navigation controller), so the environment's Back closes it and returns to
 * the shown tab before Back walks the folder history.
 */
export function usePagerView(
  shownTabId: string,
  backEntries: BackEntries,
): PagerViewState & { readonly showPlaces: () => void } {
  const [view, setView] = useState<PagerView>(INITIAL_PAGER_VIEW);
  useEffect(() => {
    if (shownTabId !== "") setView(INITIAL_PAGER_VIEW);
  }, [shownTabId]);
  useEffect(() => {
    if (!view.placesShown) return undefined;
    return backEntries.pushBackEntry(() => setView(INITIAL_PAGER_VIEW));
  }, [view.placesShown, backEntries]);
  const showPlaces = useCallback(() => setView(PLACES_PAGER_VIEW), []);
  return { view, setView, showPlaces };
}
