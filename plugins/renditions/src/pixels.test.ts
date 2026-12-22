import { describe, expect, it } from "vitest";
import { base64 } from "./base64.ts";
import { fitWithin, orient, type Pixels } from "./pixels.ts";

/** A 3 x 2 image whose red channel numbers the pixels 1 to 6, row by row. */
const IMAGE: Pixels = {
  width: 3,
  height: 2,
  data: Uint8Array.from([1, 2, 3, 4, 5, 6].flatMap((n) => [n, 0, 0, 255])),
};
const red = (pixels: Pixels) => [...pixels.data].filter((_, index) => index % 4 === 0);

describe("orient", () => {
  it("turns stored pixels upright for every EXIF orientation", () => {
    const expected: Record<number, [number, number, number[]]> = {
      1: [3, 2, [1, 2, 3, 4, 5, 6]],
      2: [3, 2, [3, 2, 1, 6, 5, 4]],
      3: [3, 2, [6, 5, 4, 3, 2, 1]],
      4: [3, 2, [4, 5, 6, 1, 2, 3]],
      5: [2, 3, [1, 4, 2, 5, 3, 6]],
      6: [2, 3, [4, 1, 5, 2, 6, 3]],
      7: [2, 3, [6, 3, 5, 2, 4, 1]],
      8: [2, 3, [3, 6, 2, 5, 1, 4]],
    };
    for (const [orientation, [width, height, pixels]] of Object.entries(expected)) {
      const upright = orient(IMAGE, Number(orientation));
      expect([upright.width, upright.height, red(upright)], orientation).toEqual([width, height, pixels]);
    }
  });

  it("fits the longer edge without enlarging, and encodes base64", () => {
    expect(fitWithin(4000, 3000, 256)).toEqual({ width: 256, height: 192 });
    expect(fitWithin(100, 3000, 128)).toEqual({ width: 4, height: 128 });
    expect(fitWithin(50, 40, 256)).toEqual({ width: 50, height: 40 });
    expect(
      ["", "f", "fo", "foo", "foob"].map((s) => base64(Uint8Array.from(s, (c) => c.charCodeAt(0)))),
    ).toEqual(["", "Zg==", "Zm8=", "Zm9v", "Zm9vYg=="]);
  });
});
