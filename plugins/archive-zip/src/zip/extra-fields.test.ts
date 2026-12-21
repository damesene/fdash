import { describe, expect, it } from "vitest";
import { ZipFormatError } from "./errors.ts";
import { applyZip64, findExtraField, timestampMtimeMs, unicodePath } from "./extra-fields.ts";
import { utf8 } from "./test-support/node-apis.ts";
import { concat, extraField } from "./test-support/zip-fixture.ts";

function u64s(...values: number[]): Uint8Array {
  const out = new Uint8Array(8 * values.length);
  const view = new DataView(out.buffer);
  for (const [i, value] of values.entries()) view.setBigUint64(8 * i, BigInt(value), true);
  return out;
}

describe("applyZip64", () => {
  it("replaces only the fields that hold 0xFFFFFFFF, in spec order", () => {
    const extra = concat(extraField(0x5455, Uint8Array.of(0)), extraField(0x0001, u64s(5_000_000_000)));
    expect(
      applyZip64(extra, { uncompressedSize: 10, compressedSize: 8, localHeaderOffset: 0xffff_ffff }),
    ).toEqual({ uncompressedSize: 10, compressedSize: 8, localHeaderOffset: 5_000_000_000 });
    const both = extraField(0x0001, u64s(7_000_000_000, 6_000_000_000));
    expect(
      applyZip64(both, { uncompressedSize: 0xffff_ffff, compressedSize: 9, localHeaderOffset: 0xffff_ffff }),
    ).toEqual({ uncompressedSize: 7_000_000_000, compressedSize: 9, localHeaderOffset: 6_000_000_000 });
  });

  it("fails when a needed value is missing", () => {
    const values = { uncompressedSize: 0xffff_ffff, compressedSize: 0xffff_ffff, localHeaderOffset: 0 };
    expect(() => applyZip64(new Uint8Array(0), values)).toThrow(ZipFormatError);
    expect(() => applyZip64(extraField(0x0001, u64s(1)), values)).toThrow(/ZIP64 extra field is missing/);
  });
});

describe("extra fields", () => {
  it("ignores a truncated trailing field", () => {
    const extra = concat(extraField(0x1234, Uint8Array.of(1)), Uint8Array.of(0x55, 0x54, 9, 0));
    expect(findExtraField(extra, 0x1234)).toEqual(Uint8Array.of(1));
    expect(findExtraField(extra, 0x5455)).toBeUndefined();
  });

  it("reads the extended timestamp only when its mtime flag is set", () => {
    const withMtime = Uint8Array.of(1, 0, 0, 0, 0);
    new DataView(withMtime.buffer).setInt32(1, -86_400, true);
    expect(timestampMtimeMs(extraField(0x5455, withMtime))).toBe(-86_400_000);
    expect(timestampMtimeMs(extraField(0x5455, Uint8Array.of(2, 1, 2, 3, 4)))).toBeUndefined();
  });

  it("reads Unicode Path fields of version 1", () => {
    const field = concat(Uint8Array.of(1, 0x78, 0x56, 0x34, 0x12), utf8("ü"));
    expect(unicodePath(extraField(0x7075, field))).toEqual({ nameCrc32: 0x12345678, name: utf8("ü") });
    expect(unicodePath(extraField(0x7075, concat(Uint8Array.of(2), field.subarray(1))))).toBeUndefined();
  });
});
