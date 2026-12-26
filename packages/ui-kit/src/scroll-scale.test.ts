import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  drawnHeight,
  MAX_DRAWN_HEIGHT,
  maxOffset,
  positionAfter,
  positionAt,
  type ScrollRange,
  scaleOf,
} from "./scroll-scale.ts";

const VIEW = 800;
/** The range of a list of so many pixels, drawn as high as it may be. */
const rangeOf = (full: number): ScrollRange => ({ full, maxTop: drawnHeight(full) - VIEW });

/** Folders of up to some five million rows. */
const full = fc.integer({ min: VIEW + 1, max: 200_000_000 });
/** A part of the whole. */
const part = fc.double({ min: 0, max: 1, noNaN: true });

describe("the scale of a list", () => {
  it("is one, and the browser's position the only one, up to the height that every browser draws", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: VIEW + 1, max: MAX_DRAWN_HEIGHT }), part, (height, at) => {
        const range = rangeOf(height);
        const top = at * range.maxTop;
        expect(scaleOf(range)).toBe(1);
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
        expect(positionAfter(middle, 0, range).offset).toBe(0);
        expect(maxOffset(range)).toBe(height - VIEW);
        // Closer to the end than a view, a jump is a step.
        if (range.maxTop - middle.top > VIEW)
          expect(positionAfter(middle, range.maxTop, range).offset).toBeCloseTo(height - VIEW, 3);
      }),
    );
  });

  it("puts the thumb where the rows are in the whole, and back", async () => {
    await fc.assert(
      fc.property(full, part, (height, at) => {
        const range = rangeOf(height);
        const { top, offset } = positionAt(at * maxOffset(range), range);
        expect(top / range.maxTop).toBeCloseTo(at, 6);
        expect(offset / maxOffset(range)).toBeCloseTo(at, 6);
      }),
    );
  });

  it("moves the rows by as much as a wheel or a finger does, within the list", async () => {
    await fc.assert(
      fc.property(full, part, fc.integer({ min: -VIEW, max: VIEW }), (height, at, step) => {
        const range = rangeOf(height);
        const before = positionAt(at * maxOffset(range), range);
        const top = Math.min(Math.max(before.top + step, 0), range.maxTop);
        const { offset } = positionAfter(before, top, range);
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThanOrEqual(maxOffset(range));
        // An end takes what is left of the thumb's last pixel with it.
        expect(Math.abs(offset - (before.offset + top - before.top))).toBeLessThanOrEqual(
          scaleOf(range) + 0.001,
        );
      }),
    );
  });
});
