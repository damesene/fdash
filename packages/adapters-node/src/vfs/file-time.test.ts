import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mtimeMsOf, utimesTime } from "./file-time.ts";

describe("mtimeMsOf", () => {
  it.each([
    [1_700_000_000_123_999_950n, 1_700_000_000_123],
    [1_700_000_000_124_000_000n, 1_700_000_000_124],
    [0n, 0],
    [-1n, -1],
    [-1_000_000n, -1],
    [-1_500_000_001n, -1_501],
  ])("rounds %d ns down to %d ms", (mtimeNs, ms) => {
    expect(mtimeMsOf({ mtimeNs })).toBe(ms);
  });
});

describe("utimesTime", () => {
  it("reads back as the same millisecond, however the system cuts it off", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: -2_000_000_000_000, max: 4_000_000_000_000 }), (ms) => {
        const seconds = Number(utimesTime(ms));
        const whole = Math.floor(seconds);
        // What libuv does with a time: nanoseconds, or steps of 100 of them on NTFS.
        for (const step of [1, 100]) {
          const ns = Math.floor(((seconds - whole) * 1e9) / step) * step;
          expect(mtimeMsOf({ mtimeNs: BigInt(whole) * 1_000_000_000n + BigInt(ns) })).toBe(ms);
        }
      }),
    );
  });
});
