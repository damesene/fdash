/**
 * The edge swipe of the single layout's pager (owner decision 2026-12-21): a swipe that starts
 * within `LEFT_EDGE_SWIPE_PX` of the left screen edge opens the first page ("Bookmarks") from any
 * tab, not only from the first. It is an ordinary swipe of the pager from a virtual position next
 * to that page: while it lasts, the page left of the one in view stands in for the first page, so
 * the finger drags "Bookmarks" in with the same feel, thresholds and glide (`pageAfterSwipe`,
 * `planPageSettle`); when the pages come to rest on the stand-in, the pager shows the first page.
 */

/**
 * The page that shows the first page while a swipe lasts: the one left of the page in view
 * (`current`), for a swipe from the left edge further right than the second page. `null`: every
 * page shows itself (no edge swipe, or the first page already is the left neighbour or in view).
 */
export function edgeStandIn(current: number, fromLeftEdge: boolean): number | null {
  return fromLeftEdge && current >= 2 ? current - 1 : null;
}

/**
 * The page the pager shows after coming to rest on page `index` (`pageAfterSwipe`): the first
 * page for the stand-in, else `index` itself.
 */
export function pageAtRest(index: number, standIn: number | null): number {
  return index === standIn ? 0 : index;
}
