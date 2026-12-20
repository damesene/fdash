import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DUAL_LAYOUT_ABOVE_PX,
  DUAL_LAYOUT_MIN_WIDTH_PX,
  decideInput,
  decideLayout,
  type Layout,
  SINGLE_LAYOUT_BELOW_PX,
} from "./layout-policy.ts";

describe("layout policy", () => {
  it("uses the brief's breakpoints", () => {
    expect([SINGLE_LAYOUT_BELOW_PX, DUAL_LAYOUT_MIN_WIDTH_PX, DUAL_LAYOUT_ABOVE_PX]).toEqual([860, 900, 940]);
  });

  it("decides a first layout at 900 px", () => {
    expect(decideLayout({ availableWidth: 899, override: "auto" })).toBe("single");
    expect(decideLayout({ availableWidth: 900, override: "auto" })).toBe("dual");
  });

  it("leaves dual only below 860 px and single only above 940 px", () => {
    expect(decideLayout({ availableWidth: 860, override: "auto", current: "dual" })).toBe("dual");
    expect(decideLayout({ availableWidth: 859, override: "auto", current: "dual" })).toBe("single");
    expect(decideLayout({ availableWidth: 940, override: "auto", current: "single" })).toBe("single");
    expect(decideLayout({ availableWidth: 941, override: "auto", current: "single" })).toBe("dual");
    expect(decideLayout({ availableWidth: 900, override: "auto", current: "single" })).toBe("single");
    expect(decideLayout({ availableWidth: 900, override: "auto", current: "dual" })).toBe("dual");
  });

  it("follows an override whatever the width", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4000 }),
        fc.constantFrom<Layout>("single", "dual"),
        (width, layout) => {
          expect(decideLayout({ availableWidth: width, override: layout, current: "dual" })).toBe(layout);
          expect(decideLayout({ availableWidth: width, override: layout, current: "single" })).toBe(layout);
        },
      ),
    );
  });

  it("never oscillates: widths inside the band keep the layout, and a switch needs a jump across it", async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2000 }), { maxLength: 60 }), (widths) => {
        let current: Layout | undefined;
        let previousWidth: number | undefined;
        for (const width of widths) {
          const next = decideLayout({ availableWidth: width, override: "auto", current });
          if (current !== undefined && next !== current) {
            // A switch needs the width outside the band, on the side of the new layout.
            if (next === "single") expect(width).toBeLessThan(SINGLE_LAYOUT_BELOW_PX);
            else expect(width).toBeGreaterThan(DUAL_LAYOUT_ABOVE_PX);
          }
          // Deciding again at the same width never changes the layout (no flip-flop).
          expect(decideLayout({ availableWidth: width, override: "auto", current: next })).toBe(next);
          if (
            previousWidth !== undefined &&
            width >= SINGLE_LAYOUT_BELOW_PX &&
            width <= DUAL_LAYOUT_ABOVE_PX
          ) {
            expect(next).toBe(current);
          }
          current = next;
          previousWidth = width;
        }
      }),
    );
  });
});

describe("input policy", () => {
  it("follows the pointer unless overridden", () => {
    expect(decideInput({ override: "auto", coarsePointer: true })).toBe("coarse");
    expect(decideInput({ override: "auto", coarsePointer: false })).toBe("fine");
    expect(decideInput({ override: "touch", coarsePointer: false })).toBe("coarse");
    expect(decideInput({ override: "mouse", coarsePointer: true })).toBe("fine");
  });
});
