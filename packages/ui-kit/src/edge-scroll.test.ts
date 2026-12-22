import { describe, expect, it } from "vitest";
import { EDGE_SCROLL_MAX_STEP_PX, EDGE_SCROLL_ZONE_PX, edgeScrollStep } from "./edge-scroll.ts";

describe("edgeScrollStep", () => {
  it("scrolls faster towards an edge, up near the top and down near the bottom, never in the middle", () => {
    expect(edgeScrollStep(300, 0, 600)).toBe(0);
    expect(edgeScrollStep(EDGE_SCROLL_ZONE_PX + 1, 0, 600)).toBe(0);
    expect(edgeScrollStep(EDGE_SCROLL_ZONE_PX / 2, 0, 600)).toBe(-EDGE_SCROLL_MAX_STEP_PX / 2);
    expect(edgeScrollStep(-50, 0, 600)).toBe(-EDGE_SCROLL_MAX_STEP_PX);
    expect(edgeScrollStep(600 - EDGE_SCROLL_ZONE_PX / 2, 0, 600)).toBe(EDGE_SCROLL_MAX_STEP_PX / 2);
    expect(edgeScrollStep(700, 0, 600)).toBe(EDGE_SCROLL_MAX_STEP_PX);
    // A short container keeps a middle: the zones take at most a quarter of it each.
    expect(edgeScrollStep(30, 0, 60)).toBe(0);
  });
});
