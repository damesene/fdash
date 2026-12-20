/**
 * The splitter between the two panels of the dual layout (owner decision 2026-12-20): the left
 * panel's share of the width in percent, stored per device. Pure maths; the ui-kit `Splitter`
 * reports pixels and keys, the app turns them into a ratio here.
 */

/** The ratio a double click, Enter or a new device starts with: exactly half each. */
export const SPLIT_DEFAULT = 50;
/** One Left or Right arrow press moves the splitter by this many percent. */
const SPLIT_KEY_STEP = 5;
/** A dragged ratio this close to the middle snaps to {@link SPLIT_DEFAULT}. */
const SPLIT_SNAP = 1;

/** The smallest and largest ratio that leave each panel at least `minPanelPx` wide. */
export function splitBounds(
  width: number,
  minPanelPx: number,
): { readonly min: number; readonly max: number } {
  if (width <= 0 || 2 * minPanelPx >= width) return { min: SPLIT_DEFAULT, max: SPLIT_DEFAULT };
  const min = (minPanelPx / width) * 100;
  return { min, max: 100 - min };
}

/** A ratio kept within the bounds for this width (a stored ratio on a narrower window, too). */
export function clampSplit(ratio: number, width: number, minPanelPx: number): number {
  const { min, max } = splitBounds(width, minPanelPx);
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT;
  return Math.min(max, Math.max(min, ratio));
}

/**
 * The ratio for a pointer `offset` pixels from the left edge of a `width` pixels wide area:
 * clamped, rounded to a tenth of a percent and snapped to the middle within {@link SPLIT_SNAP}.
 */
export function splitFromOffset(offset: number, width: number, minPanelPx: number): number {
  if (width <= 0) return SPLIT_DEFAULT;
  const raw = (offset / width) * 100;
  const snapped = Math.abs(raw - SPLIT_DEFAULT) <= SPLIT_SNAP ? SPLIT_DEFAULT : Math.round(raw * 10) / 10;
  return clampSplit(snapped, width, minPanelPx);
}

/** Keys of the focused splitter (`role="separator"`). */
export type SplitKey = "left" | "right" | "home" | "end" | "reset";

/**
 * The ratio after a key: Left and Right move by {@link SPLIT_KEY_STEP} percent, Home and End to
 * the minimum and maximum, Enter (`reset`) back to {@link SPLIT_DEFAULT}.
 */
export function splitAfterKey(ratio: number, key: SplitKey, width: number, minPanelPx: number): number {
  const { min, max } = splitBounds(width, minPanelPx);
  switch (key) {
    case "left":
      return clampSplit(ratio - SPLIT_KEY_STEP, width, minPanelPx);
    case "right":
      return clampSplit(ratio + SPLIT_KEY_STEP, width, minPanelPx);
    case "home":
      return min;
    case "end":
      return max;
    case "reset":
      return SPLIT_DEFAULT;
  }
}

/** The tip shown while dragging, e.g. "60 : 40" (whole percent, adding up to 100). */
export function splitLabel(ratio: number): string {
  const left = Math.round(ratio);
  return `${left} : ${100 - left}`;
}
