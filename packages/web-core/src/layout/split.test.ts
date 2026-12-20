import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  clampSplit,
  SPLIT_DEFAULT,
  splitAfterKey,
  splitBounds,
  splitFromOffset,
  splitLabel,
} from "./split.ts";

const WIDTH = 1000;
const MIN = 200;

describe("the panel splitter", () => {
  it("keeps each panel at least the minimum width", () => {
    expect(splitBounds(WIDTH, MIN)).toEqual({ min: 20, max: 80 });
    expect(clampSplit(5, WIDTH, MIN)).toBe(20);
    expect(clampSplit(95, WIDTH, MIN)).toBe(80);
    expect(clampSplit(Number.NaN, WIDTH, MIN)).toBe(SPLIT_DEFAULT);
    // Too narrow for two minimum panels: half each.
    expect(clampSplit(70, 300, MIN)).toBe(50);
  });

  it("turns a pointer offset into a ratio, snapping to the middle", () => {
    expect(splitFromOffset(600, WIDTH, MIN)).toBe(60);
    expect(splitFromOffset(509, WIDTH, MIN)).toBe(50);
    expect(splitFromOffset(612.34, WIDTH, MIN)).toBe(61.2);
    expect(splitFromOffset(50, WIDTH, MIN)).toBe(20);
    expect(splitFromOffset(100, 0, MIN)).toBe(SPLIT_DEFAULT);
  });

  it("moves by 5 % with the arrows, to the ends with Home and End, back to 50 with Enter", () => {
    expect(splitAfterKey(50, "left", WIDTH, MIN)).toBe(45);
    expect(splitAfterKey(50, "right", WIDTH, MIN)).toBe(55);
    expect(splitAfterKey(22, "left", WIDTH, MIN)).toBe(20);
    expect(splitAfterKey(50, "home", WIDTH, MIN)).toBe(20);
    expect(splitAfterKey(50, "end", WIDTH, MIN)).toBe(80);
    expect(splitAfterKey(73.4, "reset", WIDTH, MIN)).toBe(50);
  });

  it("always stays within its bounds", async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: -500, max: 2000, noNaN: true }),
        fc.integer({ min: 500, max: 4000 }),
        (offset, width) => {
          const ratio = splitFromOffset(offset, width, MIN);
          const { min, max } = splitBounds(width, MIN);
          return ratio >= min && ratio <= max;
        },
      ),
    );
  });

  it("labels the ratio in whole percent adding up to 100", () => {
    expect(splitLabel(60)).toBe("60 : 40");
    expect(splitLabel(33.4)).toBe("33 : 67");
  });
});
