import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  displayName,
  entryNameFromBytes,
  entryNameToBytes,
  hasEscapedBytes,
  isHiddenName,
  parseEntryName,
  splitExtension,
} from "./entry-name.ts";
import type { RootId } from "./ids.ts";
import { unwrap } from "./result.ts";
import { decodeSegment, encodeSegment, VfsPath } from "./vfs-path.ts";

describe("parseEntryName", () => {
  it.each(["a", "Alien (1979).mkv", ".hidden", "with\\backslash", "trailing.", "CON", "x".repeat(300)])(
    "accepts %j (platform rules belong to adapters)",
    (value) => {
      expect(parseEntryName(value).ok).toBe(true);
    },
  );

  it.each(["", ".", "..", "nul\u0000", "\uDC00lone", "\uD800x", "\uDCC3\uDCA9"])(
    "rejects %j as INVALID_NAME",
    (value) => {
      const result = parseEntryName(value);
      expect(result.ok ? undefined : result.error.code).toBe("INVALID_NAME");
    },
  );
});

describe("entry name helpers", () => {
  it("treats names starting with a dot as hidden", () => {
    expect(isHiddenName(unwrap(parseEntryName(".git")))).toBe(true);
    expect(isHiddenName(unwrap(parseEntryName("git")))).toBe(false);
  });

  it.each([
    ["movie.final.mkv", "movie.final", ".mkv"],
    ["README", "README", ""],
    [".bashrc", ".bashrc", ""],
    ["archive.", "archive", "."],
  ])("splits %j into %j and %j", (value, stem, ext) => {
    expect(splitExtension(unwrap(parseEntryName(value)))).toEqual({ stem, ext });
  });
});

describe("names as bytes", () => {
  const bytesOf = (name: string) => Array.from(entryNameToBytes(unwrap(parseEntryName(name))));

  it("accepts colons, slashes and backslashes; the provider decides what its platform can store", () => {
    for (const name of ["a:b", "a/b", "a\\b", "C:"]) {
      expect(parseEntryName(name).ok, name).toBe(true);
    }
  });

  it("keeps NFC and NFD forms distinct", () => {
    const nfc = unwrap(parseEntryName("\u00e9"));
    const nfd = unwrap(parseEntryName("e\u0301"));
    expect(nfc === nfd).toBe(false);
    expect(bytesOf(nfc)).not.toEqual(bytesOf(nfd));
  });

  it("escapes invalid UTF-8 bytes reversibly and shows them readably", () => {
    const name = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff, 0x62, 0xc3])));
    expect(hasEscapedBytes(name)).toBe(true);
    expect(displayName(name)).toBe("a\\xFFb\\xC3");
    expect(Array.from(entryNameToBytes(name))).toEqual([0x61, 0xff, 0x62, 0xc3]);
    expect(hasEscapedBytes(unwrap(parseEntryName("\u{1F600}")))).toBe(false);
  });

  it("round-trips any byte name a POSIX filesystem can hold (property)", async () => {
    const posixName = fc
      .uint8Array({ minLength: 1, maxLength: 24 })
      .filter((bytes) => !bytes.includes(0) && !bytes.includes(0x2f))
      .filter((bytes) => !(bytes.length <= 2 && bytes.every((byte) => byte === 0x2e)));
    await fc.assert(
      fc.property(posixName, (bytes) => {
        const name = unwrap(entryNameFromBytes(bytes));
        expect(Array.from(entryNameToBytes(name))).toEqual(Array.from(bytes));
        expect(unwrap(decodeSegment(encodeSegment(name)))).toBe(name);
      }),
    );
  });

  it("round-trips any valid Unicode name, colons and slashes included, through the text form (property)", async () => {
    const unicode = fc
      .string({ unit: "grapheme", minLength: 1, maxLength: 12 })
      .map((value) => value.replaceAll(String.fromCharCode(0), ""))
      .filter((value) => parseEntryName(value).ok);
    await fc.assert(
      fc.property(fc.oneof(unicode, fc.constantFrom("a:b", "x/y", "%2F", "100%", ":/", "//")), (value) => {
        const name = unwrap(parseEntryName(value));
        const path = VfsPath.root("media" as RootId).child(name);
        expect(unwrap(VfsPath.parseText(path.toString())).equals(path)).toBe(true);
      }),
    );
  });

  it("accepts only the canonical spelling of a name (one name, one text)", () => {
    expect(unwrap(decodeSegment("caf\u00e9"))).toBe("caf\u00e9");
    expect(unwrap(decodeSegment("a%3Ab%25%2F"))).toBe("a:b%/");
    for (const spelling of ["caf%C3%A9", "a:b", "a%3ab", "%41", "a/b", "%7F%"]) {
      expect(decodeSegment(spelling).ok, spelling).toBe(false);
    }
  });
});
