/**
 * The edge swipe to the places page (owner decision 2026-12-21): on a phone, a swipe to the right
 * that starts at the left screen edge brings in the first page ("Bookmarks") from any tab. The
 * public API of the module; everything else in this folder is internal (AGENTS.md "Features are
 * modules"). Its app half only registers it: the pager asks the enabled modules' swipe
 * targets (`swipeStandIn`). The gesture tracker's left edge zone (`fromLeftEdge`, `LEFT_EDGE_SWIPE_PX`)
 * stays core.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/edge-swipe`, the lines that
 * name `edge-swipe` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-edge-swipe.spec.ts`.
 * `pnpm check:module-removal edge-swipe` proves the rest.
 */
export { EDGE_SWIPE_MODULE } from "./edge-swipe-module.ts";
