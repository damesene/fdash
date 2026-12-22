import { describe, expect, it } from "vitest";
import { pageAtRest, swipeStandIn } from "./swipe-stand-in.ts";

describe("a swipe's stand-in", () => {
  const toPage = (page: number | null) => () => page;

  it("lets the left neighbour stand in for a page further left that a module names", () => {
    expect(swipeStandIn(4, false, [toPage(1)])).toEqual({ slot: 3, target: 1 });
    expect(pageAtRest(3, { slot: 3, target: 1 })).toBe(1);
    expect(pageAtRest(4, { slot: 3, target: 1 })).toBe(4);
  });

  it("is none without modules, for the neighbour itself, a page to the right or out of range", () => {
    expect(swipeStandIn(4, true, [])).toBeNull();
    expect(swipeStandIn(4, true, [toPage(3)])).toBeNull();
    expect(swipeStandIn(4, true, [toPage(5)])).toBeNull();
    expect(swipeStandIn(4, true, [toPage(-1)])).toBeNull();
    expect(pageAtRest(2, null)).toBe(2);
  });

  it("takes the first module that names a page", () => {
    expect(swipeStandIn(4, true, [toPage(null), toPage(0), toPage(1)])).toEqual({ slot: 3, target: 0 });
  });

  it("tells the module where the swipe began", () => {
    const seen: unknown[] = [];
    swipeStandIn(3, true, [
      (swipe) => {
        seen.push(swipe);
        return null;
      },
    ]);
    expect(seen).toEqual([{ current: 3, fromLeftEdge: true }]);
  });
});
