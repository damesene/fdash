import { VfsPathSchema } from "@fdash/contracts";
import { entryNameFromBytes, type RootId, unwrap, VfsPath } from "@fdash/domain";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromPathDto, toPathDto } from "./path-dto.ts";

describe("path DTO mapping", () => {
  it("sends valid UTF-8 names as strings and other names as bytes", () => {
    const odd = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff])));
    const path = VfsPath.root("media" as RootId).child(odd);
    expect(toPathDto(path)).toEqual({ rootId: "media", segments: [{ bytes: "Yf8=" }] });
    expect(toPathDto(unwrap(VfsPath.parseText("media:/a%3Ab")))).toEqual({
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
});
