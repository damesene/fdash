import { describe, expect, it } from "vitest";
import { firstAt, locate, savedOffset } from "./text-place.ts";

describe("the place in a text", () => {
  it("is read back only as a whole number of characters that can be reached", () => {
    expect(savedOffset({ offset: 1200 })).toBe(1200);
    for (const state of [
      undefined,
      null,
      5,
      [],
      {},
      { offset: -1 },
      { offset: 1.5 },
      { offset: "9" },
      { offset: 2 ** 40 },
    ]) {
      expect(savedOffset(state)).toBe(0);
    }
  });

  it("is found where the first line in view starts", () => {
    const ends = [10, 10, 20, 20, 30];
    for (const [top, first] of [
      [0, 0],
      [10, 2],
      [25, 4],
      [30, 5],
    ] as const) {
      expect(firstAt(ends.length, (index) => (ends[index] ?? 0) > top)).toBe(first);
    }
  });

  it("falls into the part that holds it, and past the end into the last", () => {
    expect(locate([10, 5, 5], 9)).toEqual({ part: 0, at: 9 });
    expect(locate([10, 5, 5], 10)).toEqual({ part: 1, at: 0 });
    expect(locate([10, 5, 5], 17)).toEqual({ part: 2, at: 2 });
    expect(locate([10, 5, 5], 99)).toEqual({ part: 2, at: 5 });
  });
});
