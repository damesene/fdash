/**
 * Which page the single layout's pager comes to rest on after a horizontal swipe (brief 11.7 item
 * 1): a swipe over {@link PAGE_TURN_FRACTION} of the width, or a flick faster than
 * {@link PAGE_FLICK_PX_PER_MS}, turns one page in the swipe's direction; anything less snaps back.
 * A flick against the drag (the finger changed its mind) snaps back too, so the page never moves
 * against the finger's last motion. The first and last pages stay the ends.
 */
import { PAGE_FLICK_PX_PER_MS, PAGE_TURN_FRACTION } from "./gesture-constants.ts";

export interface SwipeEnd {
  /** The page in view when the swipe began. */
  readonly current: number;
  /** Number of pages. */
  readonly count: number;
  /** Horizontal movement in pixels; negative is to the left (towards the next page). */
  readonly dx: number;
  /** Speed when the finger lifted, in pixels per millisecond (signed like `dx`). */
  readonly velocity: number;
  /** Width of one page in pixels. */
  readonly width: number;
}

export function pageAfterSwipe({ current, count, dx, velocity, width }: SwipeEnd): number {
  const flick = Math.abs(velocity) > PAGE_FLICK_PX_PER_MS;
  const againstDrag = flick && Math.sign(velocity) !== Math.sign(dx);
  const turn = !againstDrag && (flick || Math.abs(dx) > width * PAGE_TURN_FRACTION);
  const step = !turn || dx === 0 ? 0 : dx < 0 ? 1 : -1;
  return Math.min(count - 1, Math.max(0, current + step));
}
