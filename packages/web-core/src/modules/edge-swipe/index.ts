/**
 * The edge swipe to the places drawer (owner decisions 2026-12-21 and 2026-12-22): on a phone, a
 * swipe to the right that starts at the left screen edge pulls in the places drawer ("Bookmarks")
 * over any tab. The public API of the module; everything else in this folder is internal
 * (AGENTS.md "Features are modules"). Its app half only registers it: the pager asks the enabled
 * modules' drawer swipes (`swipeOpensDrawer`). The gesture tracker's left edge zone
 * (`fromLeftEdge`, `LEFT_EDGE_SWIPE_PX`), the drawer itself and the swipe to the right on the first
 * tab stay core, so with the module off the first tab still opens the drawer.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/edge-swipe`, the lines that
 * name `edge-swipe` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-edge-swipe.spec.ts`.
 * `pnpm check:module-removal edge-swipe` proves the rest.
 */
export { EDGE_SWIPE_MODULE } from "./edge-swipe-module.ts";
