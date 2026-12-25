import { describe, expect, it } from "vitest";
import { zlib } from "../support/node-apis.ts";
import { Crc32 } from "./zip-format.ts";

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function crcOf(...parts: Uint8Array[]): number {
  const crc = new Crc32();
  for (const part of parts) crc.update(part);
  return crc.digest();
}

describe("Crc32", () => {
  it("matches the standard check values", () => {
    expect(crcOf()).toBe(0);
    expect(crcOf(ascii("123456789"))).toBe(0xcbf43926);
    expect(crcOf(ascii("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("agrees with node:zlib for random data however it is split", () => {
    const data = Uint8Array.from({ length: 10_007 }, (_, i) => (i * 7919 + (i >> 3)) & 0xff);
    const expected = zlib.crc32(data) >>> 0;
    expect(crcOf(data)).toBe(expected);
    expect(crcOf(data.subarray(0, 3), data.subarray(3, 4100), data.subarray(4100))).toBe(expected);
    const oneByOne = new Crc32();
    for (let i = 0; i < 100; i++) oneByOne.update(data.subarray(i, i + 1));
    expect(oneByOne.digest()).toBe(zlib.crc32(data.subarray(0, 100)) >>> 0);
  });

  it("returns an unsigned number", () => {
    expect(crcOf(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toBeGreaterThan(0);
  });
});
