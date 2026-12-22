/**
 * The places drawer of the single layout (owner decision 2026-12-22): the places view slides in
 * from the left over the shown tab instead of being a page of the pager. A swipe to the right on
 * the first tab brings it in, and from any tab when a module says so (the `edge-swipe` module: a
 * swipe that starts at the left screen edge, `CoreModule.drawerSwipe`). The drawer follows the
 * finger and, when it lifts, snaps open or closed with the pager's thresholds
 * (`pageAfterSwipe`: a quarter of the drawer's width, or a flick) and glide (`planPageSettle`).
 * Pure maths; the app moves the drawer.
 */
import type { DrawerSwipe } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { pageAfterSwipe } from "./page-turn.ts";

/** A horizontal swipe on the pager as it locks onto its direction. */
export interface PagerSwipeStart {
  /** The page in view (0: the first tab). */
  readonly current: number;
  /** Whether it began within `LEFT_EDGE_SWIPE_PX` of the left screen edge. */
  readonly fromLeftEdge: boolean;
  /** Horizontal movement so far in pixels; positive is to the right. */
  readonly dx: number;
}

/**
 * Whether a swipe on the pager pulls the places drawer in instead of turning pages: a swipe to
 * the right on the first tab, or one that an enabled module claims (`drawerSwipes`).
 */
export function swipeOpensDrawer(
  swipe: PagerSwipeStart,
  drawerSwipes: readonly DrawerSwipe[] = ENABLED_MODULES.drawerSwipes,
): boolean {
  if (swipe.dx <= 0) return false;
  if (swipe.current <= 0) return true;
  return drawerSwipes.some((claims) => claims({ current: swipe.current, fromLeftEdge: swipe.fromLeftEdge }));
}

/** A finger dragging the drawer: from where it rested, how far, and how wide the drawer is. */
export interface DrawerDrag {
  /** Whether the drawer rested open when the finger took it. */
  readonly open: boolean;
  /** Horizontal movement in pixels; positive is to the right (towards open). */
  readonly dx: number;
  /** Width of the drawer in pixels. */
  readonly width: number;
}

/** How much of the drawer shows while a finger drags it, in pixels from 0 (closed) to `width`. */
export function drawerShown({ open, dx, width }: DrawerDrag): number {
  return Math.min(width, Math.max(0, (open ? width : 0) + dx));
}

/**
 * Whether the drawer comes to rest open after the finger lifts (`velocity` in pixels per
 * millisecond, signed like `dx`): the drawer and the tab are two pages of `pageAfterSwipe`, the
 * drawer first, so the thresholds are the pager's.
 */
export function drawerOpenAfterSwipe(drag: DrawerDrag & { readonly velocity: number }): boolean {
  const { open, dx, velocity, width } = drag;
  return pageAfterSwipe({ current: open ? 0 : 1, count: 2, dx, velocity, width }) === 0;
}
