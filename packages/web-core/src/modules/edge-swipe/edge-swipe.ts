import type { DrawerSwipe } from "../core-module.ts";

/**
 * The edge swipe of the single layout (owner decisions 2026-12-21 and 2026-12-22): a swipe to the
 * right that starts within `LEFT_EDGE_SWIPE_PX` of the left screen edge pulls in the places
 * drawer ("Bookmarks") from any tab, not only from the first; `swipeOpensDrawer` does the rest.
 */
export const edgeDrawerSwipe: DrawerSwipe = ({ fromLeftEdge }) => fromLeftEdge;
