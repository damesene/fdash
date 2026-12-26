import { describe, expect, it } from "vitest";
import { positionAt, positionOf, targetOf, thumbTop } from "./text-bar.ts";

const FILE = { start: 3, end: 5 * 1024 ** 3 };

describe("the bar of a large file", () => {
  it("is exactly at its ends at the ends of the file", () => {
    expect(positionOf({ ...FILE, top: 3, bottom: 4000 })).toBe(0);
    expect(positionOf({ ...FILE, top: FILE.end - 4000, bottom: FILE.end })).toBe(1);
    expect(positionOf({ start: 0, end: 10, top: 0, bottom: 10 })).toBe(0);
  });

  it("gives back the position it was dragged to, wherever the view cuts the text", () => {
    for (const position of [0, 0.001, 0.25, 0.5, 0.875, 1]) {
      const { byte, fraction } = targetOf(position, FILE);
      expect(fraction).toBe(position);
      for (const seenBytes of [100, 4000, 1_000_000]) {
        const top = Math.max(FILE.start, byte - fraction * seenBytes);
        const bottom = Math.min(FILE.end, byte + (1 - fraction) * seenBytes);
        expect(positionOf({ ...FILE, top, bottom })).toBeCloseTo(position, 6);
      }
    }
  });

  it("has the thumb inside of its track", () => {
    expect(thumbTop(1, 400, 30)).toBe(370);
    expect(positionAt(370, 400, 30)).toBe(1);
    expect(positionAt(-20, 400, 30)).toBe(0);
    expect(positionAt(900, 400, 30)).toBe(1);
    expect(positionAt(10, 20, 30)).toBe(0);
  });
});
