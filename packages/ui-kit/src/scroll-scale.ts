/**
 * The highest a list is drawn. Browsers cannot make an element of any height: Chromium cuts it at 2^25 pixels of the
 * device (11 million of ours on a phone with three to one), and Firefox gives one over 17.8 million no height at all.
 */
export const MAX_DRAWN_HEIGHT = 8_000_000;

/** The height a list of `full` pixels is drawn with. */
export function drawnHeight(full: number): number {
  return Math.min(full, MAX_DRAWN_HEIGHT);
}

/** Where a list is scrolled to. The two differ only in a list that is higher than it can be drawn. */
export interface ScrollPosition {
  /** What the browser says (`scrollTop`). */
  readonly top: number;
  /** The pixels of rows above the view. */
  readonly offset: number;
}

export interface ScrollRange {
  /** The height of all rows. */
  readonly full: number;
  /** The most that `top` can be. */
  readonly maxTop: number;
}

/** The pixels of rows that one pixel of the scrollbar's way stands for; 1 unless the list is too high to be drawn. */
export function scaleOf({ full, maxTop }: ScrollRange): number {
  return full <= MAX_DRAWN_HEIGHT || maxTop <= 0 ? 1 : maxOffset({ full, maxTop }) / maxTop;
}

/** The most that `offset` can be: the last row is then at the end of the view. */
export function maxOffset({ full, maxTop }: ScrollRange): number {
  return full - drawnHeight(full) + maxTop;
}

/**
 * The position after the browser scrolled from `before` to `top`. In a list that is too high to be drawn a step within
 * the view (a wheel, a finger) moves the rows by as much, and a longer one (the scrollbar's thumb) goes to the same
 * part of the whole.
 */
export function positionAfter(before: ScrollPosition, top: number, range: ScrollRange): ScrollPosition {
  const scale = scaleOf(range);
  if (scale === 1) return { top, offset: top };
  if (top === before.top) return before;
  const step = top - before.top;
  const view = drawnHeight(range.full) - range.maxTop;
  const offset = Math.abs(step) > view ? top * scale : before.offset + step;
  // An end is reached although the steps to it left less than a pixel of the scrollbar's way.
  if (top <= 0 && offset < scale) return { top, offset: 0 };
  const end = maxOffset(range);
  if (top >= range.maxTop && offset > end - scale) return { top, offset: end };
  return { top, offset: Math.min(Math.max(offset, 0), end) };
}

/** The position with `offset` pixels of rows above the view and the thumb where that is in the whole. */
export function positionAt(offset: number, range: ScrollRange): ScrollPosition {
  const scale = scaleOf(range);
  if (scale === 1) return { top: offset, offset };
  const within = Math.min(Math.max(offset, 0), maxOffset(range));
  return { top: within / scale, offset: within };
}
