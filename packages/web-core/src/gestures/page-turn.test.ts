import { describe, expect, it } from "vitest";
import { PAGE_FLICK_PX_PER_MS, PAGE_TURN_FRACTION } from "./gesture-constants.ts";
import { pageAfterSwipe } from "./page-turn.ts";

const WIDTH = 400;
const LIMIT = WIDTH * PAGE_TURN_FRACTION;
const swipe = (dx: number, velocity = 0, current = 2, count = 5) =>
  pageAfterSwipe({ current, count, dx, velocity, width: WIDTH });

describe("pageAfterSwipe", () => {
  it("turns a page only past a quarter of the width", () => {
    expect(swipe(-LIMIT)).toBe(2);
    expect(swipe(-LIMIT - 1)).toBe(3);
    expect(swipe(LIMIT)).toBe(2);
    expect(swipe(LIMIT + 1)).toBe(1);
  });

  it("turns a page on a quick flick however short it is", () => {
    expect(swipe(-20, -PAGE_FLICK_PX_PER_MS)).toBe(2);
    expect(swipe(-20, -PAGE_FLICK_PX_PER_MS - 0.01)).toBe(3);
    expect(swipe(20, PAGE_FLICK_PX_PER_MS + 0.01)).toBe(1);
  });

  it("snaps back when the finger flicks against its drag (M4-2)", () => {
    expect(swipe(-30, PAGE_FLICK_PX_PER_MS + 0.1)).toBe(2);
    expect(swipe(30, -PAGE_FLICK_PX_PER_MS - 0.1)).toBe(2);
    expect(swipe(-LIMIT - 50, PAGE_FLICK_PX_PER_MS + 0.1)).toBe(2);
    expect(swipe(-LIMIT - 50, 0.1)).toBe(3);
  });

  it("turns at most one page and stays within the pages", () => {
    expect(swipe(-3 * WIDTH, -5)).toBe(3);
    expect(swipe(-WIDTH, -1, 4)).toBe(4);
    expect(swipe(WIDTH, 1, 0)).toBe(0);
  });

  it("stays on the page without movement", () => {
    expect(swipe(0, 1)).toBe(2);
  });
});
