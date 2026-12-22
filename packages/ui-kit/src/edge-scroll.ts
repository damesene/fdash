/**
 * Scrolling a container while something is dragged near its top or bottom edge (the phone drag of
 * files, `use-edge-scroll.ts` in the app), or near a tab strip's left or right end (the same step
 * with x, left and right; `tab-strip-scroll.ts`): the closer the pointer is to the edge, or the further
 * past it, the faster the container scrolls, so a row can be dragged to a place off screen.
 */

/** How close to a scrolling container's top or bottom edge a drag scrolls it, in CSS pixels. */
export const EDGE_SCROLL_ZONE_PX = 48;
/** The most a container scrolls per animation frame, at the edge or beyond it, in CSS pixels. */
export const EDGE_SCROLL_MAX_STEP_PX = 16;

/**
 * How far to scroll per frame for a pointer at `y` over a container showing `top` to `bottom`
 * (viewport coordinates): negative scrolls up, positive down, 0 away from the edges.
 */
export function edgeScrollStep(y: number, top: number, bottom: number): number {
  const zone = Math.min(EDGE_SCROLL_ZONE_PX, (bottom - top) / 4);
  if (zone <= 0) return 0;
  const speed = (depth: number) => Math.ceil(EDGE_SCROLL_MAX_STEP_PX * Math.min(1, depth / zone));
  if (y < top + zone) return -speed(top + zone - y);
  if (y > bottom - zone) return speed(y - (bottom - zone));
  return 0;
}
