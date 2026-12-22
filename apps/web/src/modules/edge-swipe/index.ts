/**
 * The edge swipe to the places page, the app's half (owner decision 2026-12-21): nothing to run.
 * Web-core `modules/edge-swipe` names the page a swipe from the left edge brings in, and the
 * pager asks for it (`swipeStandIn`). Registered so the app runs a half of every module web-core
 * switches on; see web-core's `modules/edge-swipe/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";

export const EDGE_SWIPE_WEB_MODULE: WebModule = {
  id: "edge-swipe",
  create: () => ({ subscribe: () => () => undefined }),
};
