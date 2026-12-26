import { describe, expect, it } from "vitest";
import { utf16 } from "./testing-files.ts";
import {
  byteOrderMark,
  bytesOfUnits,
  characterStart,
  decode,
  encodingOfPart,
  unitsOfBytes,
} from "./text-encoding.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("the encoding of a text", () => {
  it("is named by a mark", () => {
    expect(byteOrderMark(utf8("\ufeffa"))).toEqual({ encoding: "utf-8", bytes: 3 });
    expect(byteOrderMark(utf16("a", "le"))).toEqual({ encoding: "utf-16le", bytes: 2 });
    expect(byteOrderMark(utf16("a", "be"))).toEqual({ encoding: "utf-16be", bytes: 2 });
    expect(byteOrderMark(utf8("a"))).toBeUndefined();
  });

  it("is told by a part that begins and ends inside of a character", () => {
    expect(encodingOfPart(utf8("日本語日本語").subarray(1, 17))).toBe("utf-8");
    expect(encodingOfPart(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]))).toBe("windows-1252");
    expect(encodingOfPart(new Uint8Array([...utf8("ěščřžýáíé"), 0xff]))).toBe("utf-8");
    expect(encodingOfPart(utf8("only ASCII"))).toBeUndefined();
  });
});

describe("characters and their bytes", () => {
  const broken = new Uint8Array([
    0x61, 0xe2, 0x82, 0x62, 0xf0, 0x9f, 0x98, 0x80, 0xff, 0xc3, 0xa9, 0xed, 0xa0, 0x80, 0xe2,
  ]);

  it("counts the units of any bytes as the decoder makes them", () => {
    for (const bytes of [utf8("a é 日 😀 z"), broken]) {
      const text = decode(bytes, "utf-8");
      expect(bytesOfUnits(bytes, text.length, "utf-8")).toBe(bytes.length);
      for (let units = 0; units <= text.length; units += 1) {
        const at = bytesOfUnits(bytes, units, "utf-8");
        const back = unitsOfBytes(bytes, at, "utf-8");
        // Inside of a pair it is the end of the character.
        expect(back === units || back === units + 1).toBe(true);
      }
    }
  });

  it("finds where a character begins", () => {
    const bytes = utf8("a😀é");
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((at) => characterStart(bytes, at, "utf-8"))).toEqual([
      0, 1, 1, 1, 1, 5, 5, 7,
    ]);
    const wide = utf16("a😀b", "be");
    expect([2, 3, 4, 5, 6, 7, 8].map((at) => characterStart(wide, at, "utf-16be"))).toEqual([
      2, 2, 4, 4, 4, 4, 8,
    ]);
  });
});
