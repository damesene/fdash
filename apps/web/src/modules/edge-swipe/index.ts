/**
 * The edge swipe to the places drawer, the app's half (owner decisions 2026-12-21 and
 * 2026-12-22): nothing to run. Web-core `modules/edge-swipe` claims a swipe from the left edge for
 * the drawer, and the pager asks for it (`swipeOpensDrawer`). Registered so the app runs a half of
 * every module web-core switches on; see web-core's `modules/edge-swipe/index.ts` for how to
 * remove the module.
 */
import type { WebModule } from "../web-module.ts";

export const EDGE_SWIPE_WEB_MODULE: WebModule = {
  id: "edge-swipe",
  create: () => ({ subscribe: () => () => undefined }),
};
