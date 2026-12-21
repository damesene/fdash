/**
 * Thresholds of the touch interaction (brief 11.7). Every number the mobile UI uses lives here,
 * so the gesture classifier, the components and the Playwright touch tests agree.
 */

/** Movement after which a gesture is classified as horizontal or vertical (direction lock). */
export const DIRECTION_LOCK_DISTANCE_PX = 10;
/** A gesture steeper than this angle from horizontal is vertical (scrolling only). */
export const VERTICAL_ANGLE_DEG = 30;
/**
 * Gestures starting this close to the right screen edge are left to the system (the back gesture
 * on that side). The left edge is the app's (owner decision 2026-12-21): {@link LEFT_EDGE_SWIPE_PX}.
 */
export const EDGE_EXCLUSION_PX = 20;
/**
 * A horizontal swipe to the right starting this close to the left screen edge opens the
 * "Bookmarks" page from any tab of the single layout (owner decision 2026-12-21); taps, long-presses
 * and vertical scrolling starting there are ordinary gestures.
 */
export const LEFT_EDGE_SWIPE_PX = 20;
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
/** Part of the pager's width a swipe must cover to turn the page. */
export const PAGE_TURN_FRACTION = 0.25;
/** A swipe faster than this (pixels per millisecond) turns the page however short it is (a flick). */
export const PAGE_FLICK_PX_PER_MS = 0.4;
/** Shortest and longest glide of the pager to its page after the finger lifts. */
export const PAGE_SETTLE_MIN_MS = 120;
export const PAGE_SETTLE_MAX_MS = 280;

/**
 * Mouse (owner decision 2026-12-20, brief 11.6): holding the right button this long on a row
 * without moving opens its context menu at the pointer (Total Commander mouse selection).
 */
export const RIGHT_HOLD_MENU_MS = 500;
/**
 * The ring that fills at the pointer while the right button is held (owner request 2026-12-21)
 * shows after this delay, so a quick right click never flashes it.
 */
export const HOLD_INDICATOR_DELAY_MS = 150;
/** Movement a held mouse button tolerates before the press counts as a drag. */
export const MOUSE_HOLD_SLOP_PX = 4;

/**
 * Touch drag and drop (owner decision 2026-12-21, brief 11.5): a finger dragging items held this
 * long over another tab of the tab strip switches to that tab (spring-loaded); the drag goes on in
 * its list.
 */
export const SPRING_LOAD_MS = 600;
/** The short haptic tick when a spring-loaded tab opens. */
export const SPRING_LOAD_TICK_MS = 10;
