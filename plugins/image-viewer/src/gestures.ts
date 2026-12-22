/**
 * Pointer gestures on the picture (fingers, mouse and pen alike): a horizontal swipe on a fitted
 * picture steps to the next or previous image, a drag on a larger one moves it, two fingers pinch
 * to zoom. The stage has `touch-action: none`, so the browser leaves every gesture to the page.
 */

/** Horizontal travel, in CSS pixels, that makes a swipe; it must also exceed the vertical one. */
const SWIPE_PX = 48;

export interface GestureTarget {
  /** The picture is larger than the stage, so a drag moves it instead of swiping. */
  pannable(): boolean;
  pan(dx: number, dy: number): void;
  swipe(direction: -1 | 1): void;
  /** A pinch starts: the scale shown now. */
  pinchStart(): number;
  pinch(startScale: number, ratio: number): void;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function attachGestures(stage: HTMLElement, target: GestureTarget): void {
  const pointers = new Map<number, Point>();
  let start: Point | undefined;
  let pinch: { readonly startScale: number; readonly startDistance: number } | undefined;

  const pair = (): [Point, Point] | undefined => {
    const [a, b] = [...pointers.values()];
    return a === undefined || b === undefined ? undefined : [a, b];
  };

  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      start = { x: event.clientX, y: event.clientY };
      pinch = undefined;
    } else {
      // A second finger: the swipe is off, a pinch starts.
      start = undefined;
      const both = pair();
      if (both !== undefined) {
        pinch = { startScale: target.pinchStart(), startDistance: Math.max(1, distance(...both)) };
      }
    }
  });

  stage.addEventListener("pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (last === undefined) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, now);
    if (pinch !== undefined) {
      const both = pair();
      if (both !== undefined) target.pinch(pinch.startScale, distance(...both) / pinch.startDistance);
      return;
    }
    if (pointers.size === 1 && target.pannable()) target.pan(now.x - last.x, now.y - last.y);
  });

  const end = (event: PointerEvent, cancelled: boolean) => {
    if (!pointers.delete(event.pointerId)) return;
    if (start !== undefined && !cancelled && pointers.size === 0 && !target.pannable()) {
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) target.swipe(dx < 0 ? 1 : -1);
    }
    if (pointers.size === 0) {
      start = undefined;
      pinch = undefined;
    }
  };
  stage.addEventListener("pointerup", (event) => end(event, false));
  stage.addEventListener("pointercancel", (event) => end(event, true));
}
