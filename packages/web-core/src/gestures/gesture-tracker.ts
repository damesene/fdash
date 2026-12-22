/**
 * Pure classification of one pointer gesture (brief 11.7 items 3, 4, 5 and 10). The app feeds it
 * pointer samples (down, moves, a timer tick for the long-press, up); it answers what the gesture
 * is, and the app scrolls, pages, selects or refreshes accordingly. No DOM: samples are plain data.
 */
import {
  DIRECTION_LOCK_DISTANCE_PX,
  EDGE_EXCLUSION_PX,
  LEFT_EDGE_SWIPE_PX,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  PULL_TO_REFRESH_PX,
  VERTICAL_ANGLE_DEG,
} from "./gesture-constants.ts";

export type PointerKind = "touch" | "pen" | "mouse";

export interface PointerSample {
  readonly pointerType: PointerKind;
  /** Position in CSS pixels from the viewport's left and top edges. */
  readonly x: number;
  readonly y: number;
  /** Time in milliseconds (any monotonic clock). */
  readonly time: number;
  readonly viewportWidth: number;
}

/**
 * - `edgeExcluded`: started at the right screen edge; the system owns it (back gesture), the app
 *   ignores it;
 * - `undecided`: has not moved far enough to be classified (a tap or a long-press so far);
 * - `horizontal` / `vertical`: direction locked until the finger lifts;
 * - `longPress`: held still long enough; moving on from here is a drag of the pressed item.
 */
export type GesturePhase = "edgeExcluded" | "undecided" | "horizontal" | "vertical" | "longPress";

export interface GestureState {
  readonly pointerType: PointerKind;
  readonly start: { readonly x: number; readonly y: number; readonly time: number };
  readonly dx: number;
  readonly dy: number;
  readonly phase: GesturePhase;
  /** The finger moved beyond {@link LONG_PRESS_SLOP_PX}: no long-press any more. */
  readonly moved: boolean;
  /** The list was scrolled to its top when the gesture began (pull to refresh possible). */
  readonly listAtTop: boolean;
  /** After a long-press, the finger moved beyond the slop: the pressed item is being dragged. */
  readonly dragging: boolean;
  /**
   * A finger started within {@link LEFT_EDGE_SWIPE_PX} of the left screen edge: a swipe of it
   * to the right may pull in the places drawer (`swipeOpensDrawer`; the `edge-swipe` module: from any
   * tab); anything else it does is as elsewhere.
   */
  readonly fromLeftEdge: boolean;
}

/** What a released gesture was. */
export type GestureEnd = "ignored" | "tap" | "longPress" | "drag" | "swipe" | "scroll" | "refresh";

export function startGesture(sample: PointerSample, options: { readonly listAtTop: boolean }): GestureState {
  // Only fingers trigger the system's edge gestures; a mouse at the edge is an ordinary pointer.
  const finger = sample.pointerType === "touch";
  const atEdge = finger && sample.x > sample.viewportWidth - EDGE_EXCLUSION_PX;
  return {
    pointerType: sample.pointerType,
    start: { x: sample.x, y: sample.y, time: sample.time },
    dx: 0,
    dy: 0,
    phase: atEdge ? "edgeExcluded" : "undecided",
    moved: false,
    listAtTop: options.listAtTop,
    dragging: false,
    fromLeftEdge: finger && sample.x < LEFT_EDGE_SWIPE_PX,
  };
}

/** Whether a movement steeper than {@link VERTICAL_ANGLE_DEG} from horizontal is vertical. */
export function isVertical(dx: number, dy: number): boolean {
  return Math.atan2(Math.abs(dy), Math.abs(dx)) > (VERTICAL_ANGLE_DEG * Math.PI) / 180;
}

export function moveGesture(state: GestureState, sample: PointerSample): GestureState {
  if (state.phase === "edgeExcluded") return state;
  const dx = sample.x - state.start.x;
  const dy = sample.y - state.start.y;
  const distance = Math.hypot(dx, dy);
  // A timer may be late: the press counts when the finger was still held long enough.
  const held = tickGesture(state, sample.time);
  const moved = held.moved || distance > LONG_PRESS_SLOP_PX;
  if (held.phase === "longPress") {
    return { ...held, dx, dy, moved, dragging: held.dragging || distance > LONG_PRESS_SLOP_PX };
  }
  if (held.phase === "undecided" && distance >= DIRECTION_LOCK_DISTANCE_PX) {
    return { ...held, dx, dy, moved, phase: isVertical(dx, dy) ? "vertical" : "horizontal" };
  }
  return { ...held, dx, dy, moved };
}

/** Time passed without a new sample (the long-press timer); fires the long-press when due. */
export function tickGesture(state: GestureState, now: number): GestureState {
  if (state.phase !== "undecided" || state.moved) return state;
  return now - state.start.time >= LONG_PRESS_MS ? { ...state, phase: "longPress" } : state;
}

/** Pull to refresh: `armed` once pulled far enough down at the top of the list. */
export function pullState(state: GestureState): "none" | "pulling" | "armed" {
  if (state.phase !== "vertical" || !state.listAtTop || state.dy <= 0) return "none";
  return state.dy >= PULL_TO_REFRESH_PX ? "armed" : "pulling";
}

/** Classifies a gesture when the finger lifts. */
export function endGesture(state: GestureState): GestureEnd {
  switch (state.phase) {
    case "edgeExcluded":
      return "ignored";
    case "undecided":
      // Less than the direction lock distance and not held: a tap, even if the finger wobbled.
      return "tap";
    case "longPress":
      return state.dragging ? "drag" : "longPress";
    case "horizontal":
      return "swipe";
    case "vertical":
      return pullState(state) === "armed" ? "refresh" : "scroll";
  }
}

/**
 * Whether a horizontal swipe pages between tabs (item 6): not in selection mode and not while
 * items are dragged (owner decision 2026-12-21: the drag switches tabs through the tab strip, and
 * a tab opened that way may have no selection).
 */
export function canSwipeTabs(options: {
  readonly selectionMode: boolean;
  readonly dragging: boolean;
}): boolean {
  return !options.selectionMode && !options.dragging;
}
