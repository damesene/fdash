import { describe, expect, it } from "vitest";
import { formatUuidV4, isUuidV4 } from "./uuid-v4.ts";

const bytes = (fill: (index: number) => number) => Uint8Array.from({ length: 16 }, (_, index) => fill(index));

describe("formatUuidV4", () => {
  it("writes the 8-4-4-4-12 form in lower case", () => {
    const id = formatUuidV4(bytes((index) => index * 17));
    expect(id).toBe("00112233-4455-4677-8899-aabbccddeeff");
  });

  it("sets the version nibble to 4 and the variant bits to 10 whatever the bytes", () => {
    for (const value of [0x00, 0xff, 0x5a, 0xa5]) {
      const id = formatUuidV4(bytes(() => value));
      expect(id[14]).toBe("4");
      expect(["8", "9", "a", "b"]).toContain(id[19]);
      expect(isUuidV4(id)).toBe(true);
    }
  });

  it("keeps every other bit of the input (122 random bits)", () => {
    expect(formatUuidV4(bytes(() => 0xff))).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(formatUuidV4(bytes(() => 0x00))).toBe("00000000-0000-4000-8000-000000000000");
  });

  it("gives distinct ids for distinct bytes", () => {
    const ids = new Set<string>();
    for (let seed = 0; seed < 256; seed++) ids.add(formatUuidV4(bytes((index) => (seed + index * 31) % 256)));
    expect(ids.size).toBe(256);
  });

  it("throws on a byte count other than 16 (a bug in the caller)", () => {
    expect(() => formatUuidV4(new Uint8Array(15))).toThrow(RangeError);
    expect(() => formatUuidV4(new Uint8Array(17))).toThrow(RangeError);
  });
});

describe("isUuidV4", () => {
  it("rejects other versions, variants and upper case", () => {
    expect(isUuidV4("00112233-4455-1677-8899-aabbccddeeff")).toBe(false);
    expect(isUuidV4("00112233-4455-4677-c899-aabbccddeeff")).toBe(false);
    expect(isUuidV4("00112233-4455-4677-8899-AABBCCDDEEFF")).toBe(false);
    expect(isUuidV4("not-a-uuid")).toBe(false);
  });
});
