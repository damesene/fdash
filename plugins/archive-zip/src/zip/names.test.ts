import { describe, expect, it } from "vitest";
import { decodeBase64, encodeBase64 } from "./base64.ts";
import { decodeCp437 } from "./cp437.ts";
import { Crc32 } from "./crc32.ts";
import { decodeEntryName, encodeEntryName, FLAG_UTF8 } from "./names.ts";
import { utf8 } from "./test-support/node-apis.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

const text = (val: string) => ({ tag: "text", val }) as const;

function crcOf(bytes: Uint8Array): number {
  const crc = new Crc32();
  crc.update(bytes);
  return crc.digest();
}

describe("decodeCp437", () => {
  it("decodes ASCII unchanged and the high half by the IBM437 table", () => {
    expect(decodeCp437(utf8("readme.txt"))).toBe("readme.txt");
    expect(decodeCp437(Uint8Array.of(0x80, 0x81, 0x9b, 0xb0, 0xe1, 0xe3, 0xfe, 0xff))).toBe("Çü¢░ßπ■\u00a0");
    expect(decodeCp437(Uint8Array.of(0xa5, 0x61, 0x6e, 0x64, 0xa3))).toBe("Ñandú");
  });

  it("maps all 256 bytes to one character each", () => {
    const all = decodeCp437(Uint8Array.from({ length: 256 }, (_, i) => i));
    expect(Array.from(all)).toHaveLength(256);
    expect(new Set(Array.from(all).slice(128)).size).toBe(128);
  });
});

describe("utf8", () => {
  it("round-trips text, including astral characters", () => {
    const sample = "žluťoučký kůň 🐎 日本";
    expect(encodeUtf8(sample)).toEqual(utf8(sample));
    expect(decodeUtf8(utf8(sample))).toBe(sample);
  });

  it("rejects invalid, overlong and surrogate sequences", () => {
    expect(decodeUtf8(Uint8Array.of(0xff))).toBeUndefined();
    expect(decodeUtf8(Uint8Array.of(0xc3))).toBeUndefined();
    expect(decodeUtf8(Uint8Array.of(0xc0, 0xaf))).toBeUndefined();
    expect(decodeUtf8(Uint8Array.of(0xed, 0xa0, 0x80))).toBeUndefined();
    expect(decodeUtf8(Uint8Array.of(0xf4, 0x90, 0x80, 0x80))).toBeUndefined();
  });

  it("decodes long names in pieces", () => {
    const long = "é".repeat(10_000);
    expect(decodeUtf8(utf8(long))).toBe(long);
  });
});

describe("base64", () => {
  it("encodes RFC 4648 test vectors and decodes them back", () => {
    const vectors: [string, string][] = [
      ["", ""],
      ["f", "Zg=="],
      ["fo", "Zm8="],
      ["foo", "Zm9v"],
      ["foob", "Zm9vYg=="],
      ["fooba", "Zm9vYmE="],
      ["foobar", "Zm9vYmFy"],
    ];
    for (const [plain, encoded] of vectors) {
      expect(encodeBase64(utf8(plain))).toBe(encoded);
      expect(decodeBase64(encoded)).toEqual(utf8(plain));
    }
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(decodeBase64(encodeBase64(all))).toEqual(all);
  });

  it("rejects text that is not padded base64", () => {
    expect(decodeBase64("Zm9")).toBeUndefined();
    expect(decodeBase64("Zm9*")).toBeUndefined();
    expect(decodeBase64("Z=9v")).toBeUndefined();
  });
});

describe("decodeEntryName", () => {
  it("splits on slashes, drops empty and dot segments and notes a directory", () => {
    expect(decodeEntryName(utf8("a//./b/c.txt"), 0)).toEqual({
      segments: [text("a"), text("b"), text("c.txt")],
      isDirectory: false,
      unsafe: false,
    });
    expect(decodeEntryName(utf8("docs/"), 0)).toEqual({
      segments: [text("docs")],
      isDirectory: true,
      unsafe: false,
    });
  });

  it("does not split on backslashes", () => {
    expect(decodeEntryName(utf8("a\\b"), 0).segments).toEqual([text("a\\b")]);
  });

  it("reads UTF-8 names with flag bit 11", () => {
    expect(decodeEntryName(utf8("složka/soubor.txt"), FLAG_UTF8).segments).toEqual([
      text("složka"),
      text("soubor.txt"),
    ]);
  });

  it("keeps an invalid UTF-8 segment as raw bytes under flag bit 11", () => {
    const raw = Uint8Array.of(0x6f, 0x6b, 0x2f, 0x62, 0xff, 0x61, 0x64);
    const name = decodeEntryName(raw, FLAG_UTF8);
    expect(name.segments).toEqual([text("ok"), { tag: "bytes", val: encodeBase64(raw.subarray(3)) }]);
    expect(encodeEntryName(name.segments, false)).toEqual(raw);
  });

  it("reads valid UTF-8 without the flag and falls back to CP437 otherwise", () => {
    expect(decodeEntryName(utf8("café"), 0).segments).toEqual([text("café")]);
    expect(decodeEntryName(Uint8Array.of(0x63, 0x61, 0x66, 0x82), 0).segments).toEqual([text("café")]);
  });

  it("prefers a Unicode Path extra field whose CRC matches the raw name", () => {
    const raw = Uint8Array.of(0x63, 0x61, 0x66, 0x82);
    const unicode = { nameCrc32: crcOf(raw), name: utf8("dir/kávé") };
    expect(decodeEntryName(raw, 0, unicode).segments).toEqual([text("dir"), text("kávé")]);
    const stale = { nameCrc32: crcOf(raw) ^ 1, name: utf8("kávé") };
    expect(decodeEntryName(raw, 0, stale).segments).toEqual([text("café")]);
  });

  it("marks parent references, absolute, drive and empty names unsafe", () => {
    for (const name of ["../x", "a/../../x", "/etc/passwd", "C:/x", "c:x", "", "./"])
      expect(decodeEntryName(utf8(name), 0).unsafe, name).toBe(true);
    expect(decodeEntryName(utf8("a/..b/c"), 0).unsafe).toBe(false);
  });

  it("marks names fdash or a disk cannot hold unsafe: NUL, more than 1,000 folders, a part over 4,096 bytes", () => {
    for (const name of ["a\0b", "a\0/b", "a/".repeat(1001), `a/${"b".repeat(4097)}`])
      expect(decodeEntryName(utf8(name), 0).unsafe, name.slice(0, 5)).toBe(true);
    expect(decodeEntryName(Uint8Array.of(0x82, 0), 0).unsafe).toBe(true);
    for (const name of ["a/".repeat(1000), `a/${"b".repeat(4096)}`])
      expect(decodeEntryName(utf8(name), 0).unsafe, name.slice(0, 5)).toBe(false);
  });
});

describe("encodeEntryName", () => {
  it("joins segments with slashes and ends a directory with one", () => {
    expect(encodeEntryName([text("a"), text("ž")], false)).toEqual(utf8("a/ž"));
    expect(encodeEntryName([text("a"), text("b")], true)).toEqual(utf8("a/b/"));
  });

  it("refuses segments that would change the path", () => {
    for (const bad of ["", ".", "..", "a/b", "a\u0000b"])
      expect(() => encodeEntryName([text(bad)], false), bad).toThrow();
    expect(() => encodeEntryName([{ tag: "bytes", val: "***" }], false)).toThrow();
  });
});
