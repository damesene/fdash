import { BOOKMARKS_PAGER_VIEW, INITIAL_PAGER_VIEW, type PagerView } from "@fdash/web-core";
import { useCallback, useEffect, useState } from "react";

/** Which page the single layout's pager shows besides the tabs, and how to change it. */
export interface PagerViewState {
  readonly view: PagerView;
  readonly setView: (view: PagerView) => void;
}

/**
 * The single layout's pager view (the phantom "Bookmarks" page), kept by the shell so the
 * `bookmarks.show` command can turn the pager to that page (owner decision 2026-12-21). The
 * "Bookmarks" page gives way when another tab is shown (keys, the strip, an opened folder); the
 * single layout also starts on the shown tab whenever it is shown.
 */
export function usePagerView(shownTabId: string): PagerViewState & { readonly showBookmarks: () => void } {
  const [view, setView] = useState<PagerView>(INITIAL_PAGER_VIEW);
  useEffect(() => {
    if (shownTabId !== "") setView(INITIAL_PAGER_VIEW);
  }, [shownTabId]);
  const showBookmarks = useCallback(() => setView(BOOKMARKS_PAGER_VIEW), []);
  return { view, setView, showBookmarks };
}
