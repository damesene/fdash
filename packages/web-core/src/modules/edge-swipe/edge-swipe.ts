import type { PageSwipeTarget } from "../core-module.ts";

/**
 * The edge swipe of the single layout's pager (owner decision 2026-12-21): a swipe that starts
 * within `LEFT_EDGE_SWIPE_PX` of the left screen edge brings in the first page ("Bookmarks") from
 * any tab, not only from the first; the pager's stand-in does the rest (`swipeStandIn`).
 */
export const edgeSwipeTarget: PageSwipeTarget = ({ fromLeftEdge }) => (fromLeftEdge ? 0 : null);
