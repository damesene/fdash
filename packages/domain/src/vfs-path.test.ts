import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { RootId } from "./ids.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const media = "media" as RootId;
const name = (value: string): EntryName => unwrap(parseEntryName(value));

/** Any string that is a valid entry name. */
const validName = fc
  .string({ unit: "grapheme", minLength: 1, maxLength: 20 })
  .filter((value) => parseEntryName(value).ok);

const rootIdArb = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,31}$/);

describe("VfsPath.parse", () => {
  it("parses the root", () => {
    const path = unwrap(VfsPath.parse(media, "/"));
    expect(path.isRoot).toBe(true);
    expect(path.toString()).toBe("media:/");
  });

  it("parses nested segments, keeping spaces and parentheses", () => {
    const path = unwrap(VfsPath.parse(media, "/Movies/Alien (1979)"));
    expect(path.segments).toEqual(["Movies", "Alien (1979)"]);
    expect(path.toString()).toBe("media:/Movies/Alien (1979)");
  });

  it.each([
    ["", "VALIDATION_ERROR"],
    ["a/b", "VALIDATION_ERROR"],
    ["//", "INVALID_NAME"],
    ["/a//b", "INVALID_NAME"],
    ["/a/", "INVALID_NAME"],
    ["/.", "INVALID_NAME"],
    ["/a/../b", "INVALID_NAME"],
    ["/..", "INVALID_NAME"],
    ["/a\u0000b", "INVALID_NAME"],
    ["/bad\uD800", "INVALID_NAME"],
  ])("rejects %j with %s", (text, code) => {
    const result = VfsPath.parse(media, text);
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error.code).toBe(code);
  });

  it("does not normalise Unicode: NFC and NFD forms stay different paths", () => {
    const nfc = unwrap(VfsPath.parse(media, "/caf\u00e9"));
    const nfd = unwrap(VfsPath.parse(media, "/cafe\u0301"));
    expect(nfc.equals(nfd)).toBe(false);
  });

  it("round-trips through the wire format for any valid segments", async () => {
    await fc.assert(
      fc.property(rootIdArb, fc.array(validName, { maxLength: 8 }), (rootId, segments) => {
        const path = VfsPath.fromSegments(rootId as RootId, segments.map(name));
        const reparsed = unwrap(VfsPath.parseText(path.toString()));
        expect(reparsed.equals(path)).toBe(true);
        expect(reparsed.toString()).toBe(path.toString());
      }),
    );
  });

  it("never yields a segment that is empty, '.', '..' or contains '/' or NUL", async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (text) => {
        const result = VfsPath.parse(media, text);
        if (result.ok) {
          for (const segment of result.value.segments) {
            expect(segment).not.toBe("");
            expect(segment).not.toBe(".");
            expect(segment).not.toBe("..");
            expect(segment).not.toContain("/");
            expect(segment).not.toContain("\u0000");
          }
        }
      }),
    );
  });
});

describe("VfsPath.parseText", () => {
  it.each([["media"], [":/a"], ["Media:/a"], ["me dia:/a"], ["media/"]])("rejects %j", (text) => {
    expect(VfsPath.parseText(text).ok).toBe(false);
  });

  it("writes a colon in a name as %3A and refuses a raw one", () => {
    const path = unwrap(VfsPath.parseText("media:/a%3Ab"));
    expect(path.rootId).toBe("media");
    expect(path.segments).toEqual(["a:b"]);
    expect(path.toString()).toBe("media:/a%3Ab");
    expect(VfsPath.parseText("media:/a:b").ok).toBe(false);
  });
});

describe("VfsPath navigation", () => {
  const movies = unwrap(VfsPath.parse(media, "/Movies"));
  const alien = movies.child(name("Alien"));

  it("child and parent are inverse", async () => {
    await fc.assert(
      fc.property(fc.array(validName, { maxLength: 6 }), validName, (segments, last) => {
        const base = VfsPath.fromSegments(media, segments.map(name));
        expect(base.child(name(last)).parent()?.equals(base)).toBe(true);
      }),
    );
  });

  it("the root has no parent and no name", () => {
    expect(VfsPath.root(media).parent()).toBeUndefined();
    expect(VfsPath.root(media).name).toBeUndefined();
  });

  it("contains and isAncestorOf respect segment boundaries", () => {
    const moviesExtra = unwrap(VfsPath.parse(media, "/MoviesExtra"));
    expect(movies.contains(alien)).toBe(true);
    expect(movies.contains(movies)).toBe(true);
    expect(movies.isAncestorOf(movies)).toBe(false);
    expect(movies.isAncestorOf(alien)).toBe(true);
    expect(movies.contains(moviesExtra)).toBe(false);
  });

  it("paths in different roots never contain each other", () => {
    const other = VfsPath.fromSegments("backup" as RootId, movies.segments);
    expect(movies.contains(other)).toBe(false);
    expect(movies.equals(other)).toBe(false);
  });

  it("relativeSegments returns the remainder or undefined", () => {
    expect(movies.relativeSegments(alien)).toEqual(["Alien"]);
    expect(alien.relativeSegments(movies)).toBeUndefined();
  });

  it("is immutable", () => {
    expect(Object.isFrozen(alien)).toBe(true);
    expect(Object.isFrozen(alien.segments)).toBe(true);
  });
});
