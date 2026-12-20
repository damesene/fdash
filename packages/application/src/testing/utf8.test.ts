import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

describe("utf8 helpers", () => {
  it.each([
    ["A", [0x41]],
    ["\u00e9", [0xc3, 0xa9]],
    ["\u20ac", [0xe2, 0x82, 0xac]],
    ["\u{1f600}", [0xf0, 0x9f, 0x98, 0x80]],
  ])("encodes %j to the standard UTF-8 bytes", (value, expected) => {
    expect([...encodeUtf8(value)]).toEqual(expected);
  });

  it("round-trips any well-formed string", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), (value) => {
        expect(decodeUtf8(encodeUtf8(value))).toBe(value);
      }),
    );
  });
});
