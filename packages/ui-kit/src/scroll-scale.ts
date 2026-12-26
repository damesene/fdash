/**
 * Chromium and Safari cut an element at 2^25 pixels of the device, of which zoom puts more into one of ours. Rounding
 * takes a little.
 */
const MAX_DEVICE_HEIGHT = 2 ** 25 - 1024;
/**
 * The highest a list is drawn whatever the browser says of its pixels: Firefox gives an element over 17.8 million no
 * height at all, and Safari's zoom (up to five times) is not part of `devicePixelRatio`.
 */
const MAX_DRAWN_HEIGHT = 6_000_000;

/** The highest a list may be drawn where so many pixels of the device make one of ours. */
export function mostDrawn(devicePixelRatio: number): number {
  return Math.min(MAX_DRAWN_HEIGHT, Math.floor(MAX_DEVICE_HEIGHT / devicePixelRatio));
}

/** Where a list is scrolled to. The two differ only in a list that is higher than it can be drawn. */
export interface ScrollPosition {
  /** What the browser says (`scrollTop`). */
  readonly top: number;
  /** The pixels of rows above the view. */
  readonly offset: number;
}

export interface ScrollRange {
  /** The most that `top` can be. */
  readonly maxTop: number;
  /** The most that `offset` can be: the last row is then at the end of the view. */
  readonly maxOffset: number;
  /** The height of the view. */
  readonly view: number;
}

/** So many views at each end the thumb moves as the rows do: less than a pixel of the scrollbar, room for a wheel. */
const END_VIEWS = 8;
/** What is left of a way that is over: the browser rounds `top` to its own pixels. */
const ROUNDING = 1;

const isScaled = ({ maxTop, maxOffset }: ScrollRange): boolean => maxTop > 0 && maxOffset > maxTop;
const within = (value: number, most: number): number => Math.min(Math.max(value, 0), most);

/** The way at each end where the thumb moves as the rows do, and what a pixel of the way between them stands for. */
function partsOf({ maxTop, maxOffset, view }: ScrollRange): { readonly end: number; readonly scale: number } {
  const end = Math.min(END_VIEWS * view, maxTop / 4);
  return { end, scale: (maxOffset - 2 * end) / (maxTop - 2 * end) };
}

/** The rows that the thumb at `top` stands for. */
function offsetAt(top: number, range: ScrollRange): number {
  const { end, scale } = partsOf(range);
  if (top <= end) return top;
  const left = range.maxTop - top;
  return left <= end ? range.maxOffset - left : end + (top - end) * scale;
}

/**
 * The position after the browser scrolled from `before` to `top`. In a list that is too high to be drawn a step (a
 * wheel, a finger) moves the rows by as much, and the scrollbar's thumb goes to the same part of the whole. What
 * tells them apart is the length of a step; `isByHand` says that the wheel or a finger scrolls, whose step is longer than
 * the view only when frames were left out.
 */
export function positionAfter(
  before: ScrollPosition,
  top: number,
  range: ScrollRange,
  isByHand = false,
): ScrollPosition {
  if (!isScaled(range)) return { top, offset: top };
  if (top === before.top) return before;
  const step = top - before.top;
  const longest = isByHand ? END_VIEWS * range.view : range.view;
  const offset = Math.abs(step) > longest ? offsetAt(top, range) : before.offset + step;
  // An end is reached although rounding left less than a pixel of the way to it.
  if (top < ROUNDING && offset < 2 * ROUNDING) return { top, offset: 0 };
  if (top > range.maxTop - ROUNDING && offset > range.maxOffset - 2 * ROUNDING)
    return { top, offset: range.maxOffset };
  return { top, offset: within(offset, range.maxOffset) };
}

/** The position with `offset` pixels of rows above the view and the thumb where that is in the whole. */
export function positionAt(offset: number, range: ScrollRange): ScrollPosition {
  if (!isScaled(range)) return { top: offset, offset };
  const { end, scale } = partsOf(range);
  const rows = within(offset, range.maxOffset);
  const left = range.maxOffset - rows;
  if (rows <= end) return { top: rows, offset: rows };
  return { top: left <= end ? range.maxTop - left : end + (rows - end) / scale, offset: rows };
}

/** Whether the thumb stands at an end of its way although there are more rows: it would stop a wheel. */
export function isStuck({ top, offset }: ScrollPosition, range: ScrollRange): boolean {
  if (!isScaled(range)) return false;
  return (
    (top < ROUNDING && offset > ROUNDING) ||
    (top > range.maxTop - ROUNDING && offset < range.maxOffset - ROUNDING)
  );
}
