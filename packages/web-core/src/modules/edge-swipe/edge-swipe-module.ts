import type { CoreModule } from "../core-module.ts";
import { edgeSwipeTarget } from "./edge-swipe.ts";

/** The edge swipe to the first page: no commands, keys or UI; a swipe target of the pager. */
export const EDGE_SWIPE_MODULE: CoreModule = { id: "edge-swipe", swipeTarget: edgeSwipeTarget };
