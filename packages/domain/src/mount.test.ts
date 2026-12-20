import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { ProviderId, RootId } from "./ids.ts";
import { mountChain, pathLineage } from "./mount.ts";
import { unwrap } from "./result.ts";
import { MAX_MOUNT_DEPTH, VfsPath } from "./vfs-path.ts";

const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const zip = "acme-zip.zip" as ProviderId;
const tar = "acme-tar.tar" as ProviderId;

describe("paths in mounted roots", () => {
  it("keep the configured root, the mount and the segments as structure", () => {
    const root = unwrap(VfsPath.mountRoot({ source: p("/media/a/b.zip"), providerId: zip }));
    const file = root.child("x.txt" as EntryName);
    expect(file.rootId).toBe("media");
    expect(file.mount?.source.toString()).toBe("/media/a/b.zip");
    expect(file.segments).toEqual(["x.txt"]);
    expect(file.rootKey).toBe("/media/a/b.zip//acme-zip.zip");
    expect(file.toString()).toBe("/media/a/b.zip//acme-zip.zip:/x.txt");
    expect(file.parent()?.isRoot).toBe(true);
    expect(root.parent()).toBeUndefined();
  });

  it("parse nested mounts from the text form and print them back", () => {
    const text = "/media/a.zip//acme-zip.zip:/inner/b.tar//acme-tar.tar:/x/y";
    const path = p(text);
    expect(path.toString()).toBe(text);
    expect(path.mountDepth).toBe(2);
    expect(path.rootId).toBe("media");
    expect(mountChain(path).map((spec) => [spec.source.toString(), spec.providerId])).toEqual([
      ["/media/a.zip", zip],
      ["/media/a.zip//acme-zip.zip:/inner/b.tar", tar],
    ]);
  });

  it("tell paths in different trees apart even with equal segments", () => {
    const inZip = p("/media/a.zip//acme-zip.zip:/x");
    expect(inZip.equals(p("/media/x"))).toBe(false);
    expect(p("/media/a.zip//acme-zip.zip:/").contains(inZip)).toBe(true);
    expect(p("/media").contains(inZip)).toBe(false);
  });

  it("reject malformed mounted paths", () => {
    for (const text of [
      "/media//acme-zip.zip:/x",
      "/media/a.zip//acme-zip.zip/x",
      "/media/a.zip//zip:/x",
      "/media/a.zip//Acme.zip:/x",
      "/media/a.zip//acme-zip.zip:x",
      "/media/a//b",
      "/BAD/a.zip//acme-zip.zip:/",
      "media:/a.zip//acme-zip.zip:/",
    ]) {
      expect(VfsPath.parseText(text).ok, text).toBe(false);
    }
  });

  it("limit nesting depth", () => {
    let path = p("/media/a.zip");
    for (let depth = 0; depth < MAX_MOUNT_DEPTH; depth += 1) {
      path = unwrap(VfsPath.mountRoot({ source: path, providerId: zip })).child("a.zip" as EntryName);
    }
    expect(path.mountDepth).toBe(MAX_MOUNT_DEPTH);
    expect(VfsPath.mountRoot({ source: path, providerId: zip }).ok).toBe(false);
    expect(VfsPath.parseText(`${path.toString()}//acme-zip.zip:/`).ok).toBe(false);
    expect(VfsPath.mountRoot({ source: p("/media"), providerId: zip }).ok).toBe(false);
  });

  it("list the lineage through source files up to the configured root", () => {
    expect(pathLineage(p("/media/d/a.zip//acme-zip.zip:/x/y")).map(String)).toEqual([
      "/media/d/a.zip//acme-zip.zip:/x/y",
      "/media/d/a.zip//acme-zip.zip:/x",
      "/media/d/a.zip//acme-zip.zip:/",
      "/media/d/a.zip",
      "/media/d",
      "/media",
    ]);
  });

  it("round-trip any nesting of any names through the text form (property)", async () => {
    const anyName = fc
      .string({ unit: "binary", minLength: 1, maxLength: 10 })
      .filter((value) => parseEntryName(value).ok && value.isWellFormed());
    const level = fc.record({
      file: fc.array(anyName, { minLength: 1, maxLength: 3 }),
      provider: fc.constantFrom(zip, tar),
    });
    await fc.assert(
      fc.property(fc.array(level, { maxLength: 4 }), fc.array(anyName, { maxLength: 3 }), (levels, inner) => {
        let root = VfsPath.root("media" as RootId);
        for (const { file, provider } of levels) {
          root = unwrap(
            VfsPath.mountRoot({ source: VfsPath.inTree(root, file as EntryName[]), providerId: provider }),
          );
        }
        const path = VfsPath.inTree(root, inner as EntryName[]);
        const parsed = unwrap(VfsPath.parseText(path.toString()));
        expect(parsed.equals(path)).toBe(true);
        expect(mountChain(parsed)).toHaveLength(levels.length);
      }),
    );
  });
});
