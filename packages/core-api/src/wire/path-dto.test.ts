import { formatPathText, formatSegmentDisplay, VfsPathSchema } from "@fdash-app/contracts";
import { displayName, entryNameFromBytes, type RootId, unwrap, VfsPath } from "@fdash-app/domain";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "./path-dto.ts";

describe("path DTO mapping", () => {
  it("sends valid UTF-8 names as strings and other names as bytes", () => {
    const odd = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff])));
    const path = VfsPath.root("media" as RootId).child(odd);
    expect(toPathDto(path)).toEqual({ rootId: "media", segments: [{ bytes: "Yf8=" }] });
    expect(toPathDto(unwrap(VfsPath.parseText("/media/a%3Ab")))).toEqual({
      rootId: "media",
      segments: ["a:b"],
    });
  });

  it("round-trips any POSIX byte name inside nested mounts through JSON (property)", async () => {
    const posixName = fc
      .uint8Array({ minLength: 1, maxLength: 16 })
      .filter((bytes) => !bytes.includes(0) && !bytes.includes(0x2f))
      .filter((bytes) => !(bytes.length <= 2 && bytes.every((byte) => byte === 0x2e)));
    await fc.assert(
      fc.property(
        fc.array(posixName, { minLength: 1, maxLength: 3 }),
        fc.array(posixName, { maxLength: 3 }),
        (outer, inner) => {
          const source = VfsPath.fromSegments(
            "media" as RootId,
            outer.map((bytes) => unwrap(entryNameFromBytes(bytes))),
          );
          const root = unwrap(VfsPath.mountRoot({ source, providerId: "acme-zip.zip" as never }));
          const path = VfsPath.inTree(
            root,
            inner.map((bytes) => unwrap(entryNameFromBytes(bytes))),
          );
          const wire = VfsPathSchema.parse(JSON.parse(JSON.stringify(toPathDto(path))));
          expect(unwrap(fromPathDto(wire)).equals(path)).toBe(true);
        },
      ),
    );
  });

  it("rejects names and mounts the domain forbids", () => {
    expect(fromPathDto({ rootId: "media", segments: [".."] }).ok).toBe(false);
    expect(fromPathDto({ rootId: "media", segments: [{ bytes: "AA==" }] }).ok).toBe(false);
    expect(
      fromPathDto({
        rootId: "media",
        mount: { source: { rootId: "media", segments: [] }, providerId: "a.b" },
        segments: [],
      }).ok,
    ).toBe(false);
  });

  it("accepts exactly one wire form per name", () => {
    const escaped = Buffer.from([0x61, 0xff]).toString("base64");
    expect(fromSegmentDto({ bytes: escaped }).ok).toBe(true);
    expect(fromSegmentDto("a\udcff").ok).toBe(false); // lone surrogate: must be { bytes }
    expect(fromSegmentDto({ bytes: Buffer.from("abc").toString("base64") }).ok).toBe(false); // must be a string
    expect(escaped).toBe("Yf8=");
    expect(fromSegmentDto({ bytes: "Yf9=" }).ok).toBe(false); // same bytes, non-canonical base64
  });

  it("formats the same text form in contracts as the domain, for any name (property)", async () => {
    const anyName = fc
      .oneof(
        fc.uint8Array({ minLength: 1, maxLength: 12 }),
        fc
          .string({ minLength: 1, maxLength: 6, unit: "binary" })
          .map((text) => new TextEncoder().encode(text)),
        fc
          .constantFrom("%", ":", "/x", "\u0001", "a b", "\u007f")
          .map((text) => new TextEncoder().encode(text)),
      )
      .filter((bytes) => bytes.length > 0 && !bytes.includes(0) && !bytes.includes(0x2f))
      .filter((bytes) => !(bytes.length <= 2 && bytes.every((byte) => byte === 0x2e)));
    await fc.assert(
      fc.property(
        fc.array(anyName, { minLength: 1, maxLength: 3 }),
        fc.array(anyName, { maxLength: 3 }),
        (outer, inner) => {
          const source = VfsPath.fromSegments(
            "media" as RootId,
            outer.map((bytes) => unwrap(entryNameFromBytes(bytes))),
          );
          const root = unwrap(VfsPath.mountRoot({ source, providerId: "acme-zip.zip" as never }));
          for (const path of [
            source,
            VfsPath.inTree(
              root,
              inner.map((bytes) => unwrap(entryNameFromBytes(bytes))),
            ),
          ]) {
            expect(formatPathText(toPathDto(path))).toBe(path.toString());
            for (const name of path.segments)
              expect(formatSegmentDisplay(toSegmentDto(name))).toBe(displayName(name));
          }
        },
      ),
    );
    expect(formatPathText({ rootId: "media", segments: [] })).toBe("/media");
  });
});
