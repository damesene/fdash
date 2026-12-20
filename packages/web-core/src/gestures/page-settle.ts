/**
 * The glide of the single layout's pager after a swipe (brief 11.7 item 1): the pages keep moving
 * at the finger's speed and slow down onto the page {@link pageAfterSwipe} chose, so a release in
 * the middle never jumps. Pure maths; the pager drives it frame by frame.
 */
import { PAGE_SETTLE_MAX_MS, PAGE_SETTLE_MIN_MS } from "./gesture-constants.ts";

export interface PageSettle {
  readonly from: number;
  readonly to: number;
  /** Milliseconds the glide takes; 0 when there is nothing to move. */
  readonly duration: number;
}

/**
 * Plans the glide from scroll offset `from` to `to`. With an ease-out cubic curve the starting
 * speed is `3 * distance / duration`, so the duration is chosen to start at the release speed
 * (`velocity`, pixels per millisecond, any sign), within the allowed range.
 */
export function planPageSettle(from: number, to: number, velocity: number): PageSettle {
  const distance = Math.abs(to - from);
  if (distance < 1) return { from, to, duration: 0 };
  const speed = Math.abs(velocity);
  const matching = speed > 0 ? (3 * distance) / speed : PAGE_SETTLE_MAX_MS;
  const duration = Math.min(PAGE_SETTLE_MAX_MS, Math.max(PAGE_SETTLE_MIN_MS, matching));
  return { from, to, duration };
}

/** Scroll offset `elapsed` milliseconds into the glide (ease-out cubic). */
export function pageSettleOffset({ from, to, duration }: PageSettle, elapsed: number): number {
  if (duration <= 0 || elapsed >= duration) return to;
  const t = Math.max(0, elapsed) / duration;
  return from + (to - from) * (1 - (1 - t) ** 3);
}
