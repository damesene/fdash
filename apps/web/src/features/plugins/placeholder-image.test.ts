import { rgbaToThumbHash } from "thumbhash";
import { describe, expect, it } from "vitest";
import { placeholderImage } from "./placeholder-image.ts";

describe("placeholderImage (ADR-0034)", () => {
  it("decodes a ThumbHash into a small PNG and ignores what it cannot read", () => {
    const rgba = new Uint8Array(4 * 4 * 4).fill(200);
    const hash = btoa(String.fromCharCode(...rgbaToThumbHash(4, 4, rgba)));
    expect(placeholderImage({ format: "thumbhash", value: hash })).toMatch(/^data:image\/png;base64,/);
    expect(placeholderImage({ format: "blurhash", value: hash })).toBeUndefined();
    expect(placeholderImage({ format: "thumbhash", value: "%%%" })).toBeUndefined();
    expect(placeholderImage(undefined)).toBeUndefined();
  });
});
