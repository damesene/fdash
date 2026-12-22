/**
 * A swipe that brings in another page than the neighbour (the single layout's pager): a module
 * may name, for a swipe as it begins, a page further left than the left neighbour
 * (`CoreModule.swipeTarget`). It is an ordinary swipe of the pager from a virtual position next to
 * that page: while it lasts, the left neighbour of the page in view stands in for it, so the
 * finger drags it in with the same feel, thresholds and glide (`pageAfterSwipe`,
 * `planPageSettle`); when the pages come to rest on the stand-in, the pager shows that page.
 */
import type { PageSwipeTarget } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";

/** The left neighbour (`slot`) drawn as page `target` while a swipe lasts. */
export interface StandIn {
  readonly slot: number;
  readonly target: number;
}

/**
 * The stand-in for a swipe that begins on page `current` (`fromLeftEdge`: within
 * `LEFT_EDGE_SWIPE_PX` of the left screen edge), from the first module that names a page left of
 * the left neighbour. `null`: every page shows itself.
 */
export function swipeStandIn(
  current: number,
  fromLeftEdge: boolean,
  targets: readonly PageSwipeTarget[] = ENABLED_MODULES.swipeTargets,
): StandIn | null {
  for (const target of targets) {
    const page = target({ current, fromLeftEdge });
    if (page !== null && page >= 0 && page < current - 1) return { slot: current - 1, target: page };
  }
  return null;
}

/**
 * The page the pager shows after coming to rest on page `index` (`pageAfterSwipe`): the stand-in's
 * target for its slot, else `index` itself.
 */
export function pageAtRest(index: number, standIn: StandIn | null): number {
  return standIn !== null && index === standIn.slot ? standIn.target : index;
}
