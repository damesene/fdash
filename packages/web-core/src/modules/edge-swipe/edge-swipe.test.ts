import { describe, expect, it } from "vitest";
import { PAGE_TURN_FRACTION } from "../../gestures/gesture-constants.ts";
import { pageAfterSwipe } from "../../gestures/page-turn.ts";
import { pageAtRest, swipeStandIn } from "../../gestures/swipe-stand-in.ts";
import { ENABLED_MODULES } from "../registry.ts";
import { edgeSwipeTarget } from "./edge-swipe.ts";

const edgeStandIn = (current: number, fromLeftEdge: boolean) =>
  swipeStandIn(current, fromLeftEdge, [edgeSwipeTarget]);

const WIDTH = 400;
const COUNT = 6; // "Bookmarks", four tabs, "New tab"

/** Where a swipe of `dx` from page `current` leaves the pager, with or without the edge start. */
function rest(current: number, dx: number, fromLeftEdge: boolean, velocity = 0): number {
  const standIn = edgeStandIn(current, fromLeftEdge);
  return pageAtRest(pageAfterSwipe({ current, count: COUNT, dx, velocity, width: WIDTH }), standIn);
}

describe("edgeStandIn", () => {
  it("lets the left neighbour stand in for the first page on an edge swipe beyond the first tab", () => {
    expect(edgeStandIn(2, true)).toEqual({ slot: 1, target: 0 });
    expect(edgeStandIn(4, true)).toEqual({ slot: 3, target: 0 });
  });

  it("is the pager's swipe target while the module is on", () => {
    expect(ENABLED_MODULES.swipeTargets).toContain(edgeSwipeTarget);
  });

  it("leaves every page as it is without the edge start, on the first tab and on the first page", () => {
    expect(edgeStandIn(3, false)).toBeNull();
    expect(edgeStandIn(1, true)).toBeNull();
    expect(edgeStandIn(0, true)).toBeNull();
  });
});

describe("an edge swipe", () => {
  const far = WIDTH * PAGE_TURN_FRACTION + 1;

  it("to the right opens the first page from a middle tab", () => {
    expect(rest(3, far, true)).toBe(0);
    expect(rest(2, far, true)).toBe(0);
  });

  it("from inside the screen turns to the previous tab", () => {
    expect(rest(3, far, false)).toBe(2);
  });

  it("from the first tab opens the first page either way", () => {
    expect(rest(1, far, true)).toBe(0);
    expect(rest(1, far, false)).toBe(0);
  });

  it("springs back when it is too short and slow, with the pager's thresholds", () => {
    expect(rest(3, far - 2, true)).toBe(3);
    expect(rest(3, 20, true, 1)).toBe(0); // a flick
  });

  it("to the left turns to the next page as any swipe does", () => {
    expect(rest(3, -far, true)).toBe(4);
  });
});
