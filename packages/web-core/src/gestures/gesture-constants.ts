/**
 * Thresholds of the touch interaction (brief 11.7). Every number the mobile UI uses lives here,
 * so the gesture classifier, the components and the Playwright touch tests agree.
 */

/** Movement after which a gesture is classified as horizontal or vertical (direction lock). */
export const DIRECTION_LOCK_DISTANCE_PX = 10;
/** A gesture steeper than this angle from horizontal is vertical (scrolling only). */
export const VERTICAL_ANGLE_DEG = 30;
/** Gestures starting this close to the left or right screen edge are left to the system. */
export const EDGE_EXCLUSION_PX = 20;
/** Holding a finger this long without moving is a long-press. */
export const LONG_PRESS_MS = 450;
/**
 * Movement a long-press tolerates (a finger is never perfectly still). Smaller than the direction
 * lock distance, so a gesture is never both a long-press and a swipe.
 */
export const LONG_PRESS_SLOP_PX = 8;
/** Pulling down at the top of a list by this much and releasing refreshes it. */
export const PULL_TO_REFRESH_PX = 64;
/** Smallest width and height of a touch target. */
export const MIN_TOUCH_TARGET_PX = 44;
