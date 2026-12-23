import { rgbaToThumbHash } from "thumbhash";
import { describe, expect, it } from "vitest";
import { decodePlaceholder, placeholderSize } from "./placeholder.ts";

/** A ThumbHash of a flat 40 x 20 image, in base64, as fdash hands it over. */
function hashOf(width: number, height: number): string {
  const rgba = new Uint8Array(width * height * 4).fill(180);
  return btoa(String.fromCharCode(...rgbaToThumbHash(width, height, rgba)));
}

describe("decodePlaceholder", () => {
  it("decodes a ThumbHash into a tiny PNG and the picture's shape", () => {
    const decoded = decodePlaceholder({ format: "thumbhash", value: hashOf(40, 20) });
    expect(decoded?.src).toMatch(/^data:image\/png;base64,/);
    expect(decoded?.aspectRatio).toBeCloseTo(2, 0);
  });

  it("ignores other formats and values that do not decode", () => {
    expect(decodePlaceholder({ format: "blurhash", value: "LKO2?U%2Tw=w" })).toBeUndefined();
    expect(decodePlaceholder({ format: "thumbhash", value: "!!!" })).toBeUndefined();
    expect(decodePlaceholder(undefined)).toBeUndefined();
  });
});

describe("placeholderSize", () => {
  it("is the largest box of the shape inside the stage", () => {
    expect(placeholderSize(2, { width: 1000, height: 800 })).toEqual({ width: 1000, height: 500 });
    expect(placeholderSize(0.5, { width: 1000, height: 800 })).toEqual({ width: 400, height: 800 });
  });
});
