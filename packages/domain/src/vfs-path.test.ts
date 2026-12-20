import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type EntryName, entryNameFromBytes, parseEntryName } from "./entry-name.ts";
import type { ProviderId, RootId } from "./ids.ts";
import { unwrap } from "./result.ts";
import { MAX_MOUNT_DEPTH, VfsPath } from "./vfs-path.ts";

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
    expect(path.toString()).toBe("/media");
  });

  it("parses nested segments, keeping spaces and parentheses", () => {
    const path = unwrap(VfsPath.parse(media, "/Movies/Alien (1979)"));
    expect(path.segments).toEqual(["Movies", "Alien (1979)"]);
    expect(path.toString()).toBe("/media/Movies/Alien (1979)");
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
  it("reads the Unix-like form: the root id is the first segment", () => {
    expect(unwrap(VfsPath.parseText("/media")).equals(VfsPath.root(media))).toBe(true);
    const path = unwrap(VfsPath.parseText("/media/Deep/level 1"));
    expect(path.rootId).toBe("media");
    expect(path.segments).toEqual(["Deep", "level 1"]);
    expect(path.toString()).toBe("/media/Deep/level 1");
  });

  it.each([
    [""],
    ["/"],
    ["//"],
    ["media"],
    ["media:/a"],
    ["media:/"],
    ["/media/"],
    ["/media/a/"],
    ["/media//a"],
    ["/Media/a"],
    ["/me dia/a"],
    ["/me%64ia/a"],
    ["media/a"],
    ["/media/./a"],
  ])("rejects %j", (text) => {
    expect(VfsPath.parseText(text).ok).toBe(false);
  });

  it("writes a colon in a name as %3A and refuses a raw one", () => {
    const path = unwrap(VfsPath.parseText("/media/a%3Ab"));
    expect(path.rootId).toBe("media");
    expect(path.segments).toEqual(["a:b"]);
    expect(path.toString()).toBe("/media/a%3Ab");
    expect(VfsPath.parseText("/media/a:b").ok).toBe(false);
  });
});

describe("text form (properties)", () => {
  /** Any name: Unicode with `/`, `:`, `%` and control characters, or raw bytes that may not be UTF-8. */
  const anyName: fc.Arbitrary<EntryName> = fc.oneof(
    fc
      .string({ unit: "binary", minLength: 1, maxLength: 12 })
      .filter((value) => value.isWellFormed() && parseEntryName(value).ok)
      .map(name),
    fc
      .array(fc.constantFrom("/", ":", "%", "%2F", "\u0001", "\u001f", "\u007f", "a", "é"), {
        minLength: 1,
        maxLength: 6,
      })
      .map((parts) => parts.join(""))
      .filter((value) => parseEntryName(value).ok)
      .map(name),
    fc
      .uint8Array({ minLength: 1, maxLength: 12 })
      .filter((bytes) => !bytes.includes(0) && !bytes.includes(0x2f))
      .filter((bytes) => !(bytes.length <= 2 && bytes.every((byte) => byte === 0x2e)))
      .map((bytes) => unwrap(entryNameFromBytes(bytes))),
  );
  const providerArb = fc.constantFrom("acme-zip.zip", "acme-tar.tar", "x.y") as fc.Arbitrary<ProviderId>;
  const level = fc.record({ file: fc.array(anyName, { minLength: 1, maxLength: 3 }), provider: providerArb });
  const anyPath: fc.Arbitrary<VfsPath> = fc
    .tuple(rootIdArb, fc.array(level, { maxLength: MAX_MOUNT_DEPTH }), fc.array(anyName, { maxLength: 4 }))
    .map(([rootId, levels, inner]) => {
      let root = VfsPath.root(rootId as RootId);
      for (const { file, provider } of levels) {
        root = unwrap(VfsPath.mountRoot({ source: VfsPath.inTree(root, file), providerId: provider }));
      }
      return VfsPath.inTree(root, inner);
    });

  /** Structural equality, without the text form (`equals` compares mounts by their text). */
  const sameStructure = (a: VfsPath, b: VfsPath): boolean =>
    a.rootId === b.rootId &&
    a.segments.length === b.segments.length &&
    a.segments.every((segment, index) => segment === b.segments[index]) &&
    (a.mount === undefined || b.mount === undefined
      ? a.mount === b.mount
      : a.mount.providerId === b.mount.providerId && sameStructure(a.mount.source, b.mount.source));

  it("round-trips any path, mounts nested up to MAX_MOUNT_DEPTH, through the text form", async () => {
    await fc.assert(
      fc.property(anyPath, (path) => {
        const text = path.toString();
        expect(text.startsWith(`/${path.rootId}`)).toBe(true);
        const parsed = unwrap(VfsPath.parseText(text));
        expect(sameStructure(parsed, path)).toBe(true);
        expect(parsed.mountDepth).toBe(path.mountDepth);
        expect(parsed.toString()).toBe(text);
      }),
    );
  });

  it("gives different paths different texts", async () => {
    await fc.assert(
      fc.property(anyPath, anyPath, (a, b) => {
        expect(a.toString() === b.toString()).toBe(sameStructure(a, b));
      }),
    );
  });

  it("accepts only the canonical text: whatever parses prints back unchanged", async () => {
    const pieces = fc.constantFrom(
      "/",
      "//",
      ":",
      "%",
      "%2F",
      "%2f",
      "%3A",
      "media",
      "a",
      "acme-zip.zip",
      ".",
      "..",
    );
    await fc.assert(
      fc.property(fc.array(pieces, { maxLength: 10 }), (parts) => {
        const text = parts.join("");
        const parsed = VfsPath.parseText(text);
        if (parsed.ok) expect(parsed.value.toString()).toBe(text);
      }),
    );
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
