import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isStuck, mostDrawn, positionAfter, positionAt, type ScrollRange } from "./scroll-scale.ts";

const VIEW = 800;
const MOST = mostDrawn(1);
/** The range of a list of so many pixels, drawn as high as it may be. */
const rangeOf = (full: number): ScrollRange => ({
  maxTop: Math.min(full, MOST) - VIEW,
  maxOffset: full - VIEW,
  view: VIEW,
});

/** Folders of up to some five million rows. */
const full = fc.integer({ min: VIEW + 1, max: 200_000_000 });
/** A part of the whole. */
const part = fc.double({ min: 0, max: 1, noNaN: true });

it("draws a list no higher than the browser does at any zoom", () => {
  for (const ratio of [1, 1.25, 3, 4.2, 5, 10, 25]) expect(mostDrawn(ratio) * ratio).toBeLessThan(2 ** 25);
});

describe("the scale of a list", () => {
  it("is one, and the browser's position the only one, up to the height that is drawn", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: VIEW + 1, max: MOST }), part, (height, at) => {
        const range = rangeOf(height);
        const top = at * range.maxTop;
        expect(positionAfter({ top: 0, offset: 0 }, top, range)).toEqual({ top, offset: top });
        expect(positionAt(top, range)).toEqual({ top, offset: top });
      }),
    );
  });

  it("keeps the ends: the thumb at the end shows the last row, at the start the first", async () => {
    await fc.assert(
      fc.property(full, (height) => {
        const range = rangeOf(height);
        const middle = positionAt(height / 2, range);
        expect(positionAfter(middle, 0, range).offset).toBeCloseTo(0, 3);
        expect(positionAfter(middle, range.maxTop, range).offset).toBeCloseTo(height - VIEW, 3);
      }),
    );
  });

  it("puts the thumb where the rows are in the whole, to less than a pixel of the scrollbar", async () => {
    await fc.assert(
      fc.property(full, part, (height, at) => {
        const range = rangeOf(height);
        const { top, offset } = positionAt(at * range.maxOffset, range);
        expect(Math.abs(top / range.maxTop - at) * VIEW).toBeLessThan(1);
        expect(offset / range.maxOffset).toBeCloseTo(at, 6);
      }),
    );
  });

  it("moves the rows by as much as a wheel or a finger does, and leaves it a way as long as there are rows", async () => {
    await fc.assert(
      fc.property(full, part, fc.integer({ min: -4 * VIEW, max: 4 * VIEW }), (height, at, step) => {
        const range = rangeOf(height);
        const before = positionAt(at * range.maxOffset, range);
        const top = Math.min(Math.max(before.top + step, 0), range.maxTop);
        const after = positionAfter(before, top, range, true);
        const wanted = Math.min(Math.max(before.offset + step, 0), range.maxOffset);
        expect(Math.abs(after.offset - wanted)).toBeLessThanOrEqual(2);
        expect(isStuck(after, range)).toBe(false);
      }),
    );
  });
});
