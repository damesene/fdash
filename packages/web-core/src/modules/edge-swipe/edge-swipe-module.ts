import type { CoreModule } from "../core-module.ts";
import { edgeDrawerSwipe } from "./edge-swipe.ts";

/** The edge swipe to the places drawer: no commands, keys or UI; a drawer swipe of the pager. */
export const EDGE_SWIPE_MODULE: CoreModule = { id: "edge-swipe", drawerSwipe: edgeDrawerSwipe };
