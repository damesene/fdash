// @vitest-environment happy-dom
import {
  DIRECTION_LOCK_DISTANCE_PX,
  EDGE_EXCLUSION_PX,
  type GestureState,
  LEFT_EDGE_SWIPE_PX,
  LONG_PRESS_MS,
  PULL_TO_REFRESH_PX,
} from "@fdash-app/web-core";
import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TouchGestureHandlers, useTouchGestures } from "./use-touch-gestures.ts";

afterEach(cleanup);

/** A rendered element for the hook to watch. */
function renderedElement(): HTMLElement {
  let element: HTMLElement | null = null;
  render(
    <div
      ref={(node) => {
        element = node;
      }}
    />,
  );
  if (element === null) throw new Error("not rendered");
  return element;
}
beforeEach(() => {
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

const WIDTH = 400;

/** A touch event as the browser sends it: one finger at `x`, `y` at `time` ms (none when lifted). */
function touch(
  element: HTMLElement,
  type: string,
  point: readonly [number, number] | null,
  time: number,
): Event {
  return touches(element, type, point === null ? [] : [point], time);
}

/** A touch event with every finger on the screen at `time` ms. */
function touches(
  element: HTMLElement,
  type: string,
  points: readonly (readonly [number, number])[],
  time: number,
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = points.map((point) => ({ clientX: point[0], clientY: point[1] }));
  Object.defineProperty(event, "touches", { value: touches });
  Object.defineProperty(event, "timeStamp", { value: time });
  element.dispatchEvent(event);
  return event;
}

/** How far a gesture pulls the list down at its top, as the core classifies it. */
function pullOf(state: GestureState | null): string {
  if (state === null || state.phase !== "vertical" || !state.listAtTop || state.dy <= 0) return "none";
  return state.dy >= PULL_TO_REFRESH_PX ? "armed" : "pulling";
}

function setup(handlers: Partial<TouchGestureHandlers> = {}) {
  const element = renderedElement();
  const events: string[] = [];
  let pull = "none";
  const all: TouchGestureHandlers = {
    viewportWidth: () => WIDTH,
    canSwipe: () => true,
    onLongPress: () => events.push("longPress"),
    onSwipeMove: (dx, fromLeftEdge) => events.push(`move ${dx}${fromLeftEdge ? " from edge" : ""}`),
    onSwipeEnd: (dx) => events.push(`swipe ${dx}`),
    onGesture: (state) => {
      const next = pullOf(state);
      if (next !== pull) events.push(`pull ${next}`);
      pull = next;
    },
    onEnd: (end) => events.push(`end ${end}`),
    ...handlers,
  };
  renderHook(() => useTouchGestures(element, all));
  return { element, events };
}

/** Moves a finger in a straight line in `steps` moves, then lifts it. */
function gesture(element: HTMLElement, from: [number, number], to: [number, number], steps = 4) {
  touch(element, "touchstart", from, 0);
  for (let step = 1; step <= steps; step += 1) {
    const point: [number, number] = [
      from[0] + ((to[0] - from[0]) * step) / steps,
      from[1] + ((to[1] - from[1]) * step) / steps,
    ];
    touch(element, "touchmove", point, step * 10);
  }
  touch(element, "touchend", null, steps * 10 + 10);
}

describe("useTouchGestures", () => {
  it("swipes sideways past the direction lock and reports the end", () => {
    const { element, events } = setup();
    gesture(element, [200, 100], [120, 105]);
    expect(events).toContain("swipe -80");
    expect(events.at(-1)).toBe("end swipe");
  });

  it("keeps the browser from scrolling during a swipe, so it starts no fling of its own", () => {
    // A fling the browser starts from a swipe's slight vertical drift swallows the next tap
    // (Chrome drops a tap that stops a fling): the swipe's moves cancel the browser's scrolling.
    const { element } = setup();
    touch(element, "touchstart", [200, 100], 0);
    const moves = [160, 120, 80].map((x, index) => touch(element, "touchmove", [x, 103], (index + 1) * 10));
    touch(element, "touchend", null, 50);
    expect(moves.map((event) => event.defaultPrevented)).toEqual([true, true, true]);
  });

  it("leaves vertical scrolling and taps to the browser", () => {
    const { element } = setup();
    touch(element, "touchstart", [200, 100], 0);
    const moves = [140, 180, 220].map((y, index) => touch(element, "touchmove", [202, y], (index + 1) * 10));
    touch(element, "touchend", null, 50);
    expect(moves.some((event) => event.defaultPrevented)).toBe(false);
  });

  it("does not hold up the browser's scrolling where nothing swipes (the passive listener)", () => {
    const { element } = setup({ canSwipe: () => false });
    touch(element, "touchstart", [200, 100], 0);
    const moves = [160, 120, 80].map((x, index) => touch(element, "touchmove", [x, 103], (index + 1) * 10));
    touch(element, "touchend", null, 50);
    expect(moves.some((event) => event.defaultPrevented)).toBe(false);
  });

  it("does not swipe below the direction lock distance (a tap)", () => {
    const { element, events } = setup();
    gesture(element, [200, 100], [200 - DIRECTION_LOCK_DISTANCE_PX + 2, 100], 1);
    expect(events).toEqual(["end tap"]);
  });

  it("does not swipe when paging is not allowed (selection mode)", () => {
    const { element, events } = setup({ canSwipe: () => false });
    gesture(element, [200, 100], [100, 100]);
    expect(events.filter((event) => event.startsWith("swipe") || event.startsWith("move"))).toEqual([]);
  });

  it("leaves a touch starting at the right screen edge to the system", () => {
    const { element, events } = setup();
    const x = WIDTH - EDGE_EXCLUSION_PX + 1;
    gesture(element, [x, 100], [x - 150, 100]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(events).toEqual(["end ignored"]);
  });

  it("reports a swipe starting in the left edge zone as one from the edge, and only that one", () => {
    const edge = setup();
    gesture(edge.element, [LEFT_EDGE_SWIPE_PX - 1, 100], [LEFT_EDGE_SWIPE_PX + 149, 100]);
    expect(edge.events).toContain("move 150 from edge");
    expect(edge.events.slice(-2)).toEqual(["swipe 150", "end swipe"]);
    cleanup();
    const inside = setup();
    gesture(inside.element, [LEFT_EDGE_SWIPE_PX, 100], [LEFT_EDGE_SWIPE_PX + 150, 100]);
    expect(inside.events).toContain("move 150");
  });

  it("long-presses and scrolls from the left edge zone as anywhere else", () => {
    const held = setup();
    touch(held.element, "touchstart", [5, 100], 0);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    touch(held.element, "touchend", null, LONG_PRESS_MS + 50);
    expect(held.events).toEqual(["longPress", "end longPress"]);
    cleanup();
    const scrolled = setup();
    gesture(scrolled.element, [5, 300], [8, 100]);
    expect(scrolled.events.filter((event) => event.startsWith("move"))).toEqual([]);
    expect(scrolled.events.at(-1)).toBe("end scroll");
  });

  it("fires a long-press after the hold time with a still finger, not before", () => {
    const { element, events } = setup();
    touch(element, "touchstart", [200, 100], 0);
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(events).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(events).toEqual(["longPress"]);
    touch(element, "touchend", null, LONG_PRESS_MS + 50);
    expect(events).toEqual(["longPress", "end longPress"]);
  });

  it("reports a pull armed only at the top of the list, and ends it as a refresh on release", () => {
    const top = setup({ listAtTop: () => true });
    gesture(top.element, [200, 100], [200, 100 + PULL_TO_REFRESH_PX]);
    expect(top.events).toContain("pull armed");
    expect(top.events.slice(-2)).toEqual(["pull none", "end refresh"]);
    cleanup();
    const scrolled = setup({ listAtTop: () => false });
    gesture(scrolled.element, [200, 100], [200, 100 + PULL_TO_REFRESH_PX]);
    expect(scrolled.events).toEqual(["end scroll"]);
  });

  it("asks whether the list is at its top when the finger goes down", () => {
    let atTop = false;
    const { element, events } = setup({ listAtTop: () => atTop });
    atTop = true;
    gesture(element, [200, 100], [200, 100 + PULL_TO_REFRESH_PX]);
    expect(events).toContain("end refresh");
  });

  it("a short pull does not refresh", () => {
    const { element, events } = setup({ listAtTop: () => true });
    gesture(element, [200, 100], [200, 100 + PULL_TO_REFRESH_PX - 8]);
    expect(events).not.toContain("end refresh");
    expect(events.at(-1)).toBe("end scroll");
  });

  it("a cancelled touch snaps a swipe back and ends as ignored", () => {
    const { element, events } = setup();
    touch(element, "touchstart", [200, 100], 0);
    touch(element, "touchmove", [150, 100], 10);
    touch(element, "touchcancel", null, 20);
    expect(events.slice(-2)).toEqual(["swipe 0", "end ignored"]);
  });

  it("a second finger during a swipe snaps it back and ends it as ignored", () => {
    const { element, events } = setup();
    touch(element, "touchstart", [200, 100], 0);
    touch(element, "touchmove", [150, 100], 10);
    touches(
      element,
      "touchstart",
      [
        [150, 100],
        [300, 300],
      ],
      20,
    );
    expect(events.slice(-2)).toEqual(["swipe 0", "end ignored"]);
    touch(element, "touchend", null, 30);
    expect(events.slice(-2)).toEqual(["swipe 0", "end ignored"]);
  });

  it("a second finger before any movement ends the gesture without a long-press", () => {
    const { element, events } = setup();
    touch(element, "touchstart", [200, 100], 0);
    touches(
      element,
      "touchstart",
      [
        [200, 100],
        [300, 300],
      ],
      20,
    );
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(events).toEqual(["end ignored"]);
  });
});
