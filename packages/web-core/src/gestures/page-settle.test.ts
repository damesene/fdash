import { describe, expect, it } from "vitest";
import { PAGE_SETTLE_MAX_MS, PAGE_SETTLE_MIN_MS } from "./gesture-constants.ts";
import { pageSettleOffset, planPageSettle } from "./page-settle.ts";

describe("planPageSettle", () => {
  it("does not move when the pages already rest on the target", () => {
    expect(planPageSettle(400, 400.4, 2).duration).toBe(0);
  });

  it("starts at the finger's release speed", () => {
    // 200 px left at 2.5 px/ms: an ease-out cubic starting at that speed takes 3 * 200 / 2.5 = 240 ms.
    expect(planPageSettle(200, 400, 2.5).duration).toBe(240);
    expect(planPageSettle(200, 400, -2.5).duration).toBe(240);
  });

  it("stays within the allowed glide times", () => {
    expect(planPageSettle(0, 400, 50).duration).toBe(PAGE_SETTLE_MIN_MS);
    expect(planPageSettle(0, 400, 0.1).duration).toBe(PAGE_SETTLE_MAX_MS);
    expect(planPageSettle(0, 400, 0).duration).toBe(PAGE_SETTLE_MAX_MS);
  });
});

describe("pageSettleOffset", () => {
  const settle = planPageSettle(100, 500, 0);

  it("starts at the release point and ends exactly on the page", () => {
    expect(pageSettleOffset(settle, 0)).toBe(100);
    expect(pageSettleOffset(settle, settle.duration)).toBe(500);
    expect(pageSettleOffset(settle, settle.duration + 50)).toBe(500);
  });

  it("moves forward on every frame and slows down towards the end", () => {
    const frames = Array.from({ length: 15 }, (_, i) =>
      pageSettleOffset(settle, ((i + 1) * settle.duration) / 15),
    );
    const steps = frames.map((offset, i) => offset - (i === 0 ? 100 : (frames[i - 1] ?? 0)));
    expect(steps.every((step) => step > 0)).toBe(true);
    expect(steps[0]).toBeGreaterThan(steps[steps.length - 1] ?? 0);
  });

  it("glides back as well (a short swipe snaps back to the page it started on)", () => {
    const back = planPageSettle(480, 400, 0);
    expect(pageSettleOffset(back, back.duration / 2)).toBeLessThan(480);
    expect(pageSettleOffset(back, back.duration / 2)).toBeGreaterThan(400);
  });
});
