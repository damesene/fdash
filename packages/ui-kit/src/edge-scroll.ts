/**
 * Scrolling a container while something is dragged near its top or bottom edge (the
 * `ReorderList` grip): the closer the pointer is to the edge, or the further past it, the faster
 * the container scrolls, so a row can be dragged to a place off screen with a mouse or a finger.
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

/**
 * The nearest ancestor of `element` that scrolls vertically now (content taller than it,
 * `overflow-y` auto or scroll); `null` when there is none (the app never scrolls as a whole).
 */
export function scrollParent(element: Element): Element | null {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1) continue;
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}
