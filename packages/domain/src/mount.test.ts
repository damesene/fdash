import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { ProviderId, RootId } from "./ids.ts";
import {
  configuredRootOf,
  isMountRootId,
  mountChain,
  mountDepth,
  mountRootId,
  mountSpecOf,
  parseRootId,
  pathLineage,
} from "./mount.ts";
import { unwrap } from "./result.ts";
import { MAX_MOUNT_DEPTH, VfsPath } from "./vfs-path.ts";

const p = (text: string): VfsPath => unwrap(VfsPath.parseWire(text));
const zip = "acme-zip.zip" as ProviderId;
const tar = "acme-tar.tar" as ProviderId;

describe("mounted roots", () => {
  it("derive a deterministic root id from the source file and the provider", () => {
    const rootId = unwrap(mountRootId({ source: p("media:/a/b.zip"), providerId: zip }));
    expect(rootId).toBe("media:/a/b.zip//acme-zip.zip");
    expect(isMountRootId(rootId)).toBe(true);
    expect(isMountRootId("media" as RootId)).toBe(false);
    expect(mountSpecOf(rootId)?.source.toString()).toBe("media:/a/b.zip");
    expect(mountSpecOf(rootId)?.providerId).toBe(zip);
  });

  it("parse paths inside nested mounts and print them back", () => {
    const text = "media:/a.zip//acme-zip.zip:/inner/b.tar//acme-tar.tar:/x/y";
    const path = p(text);
    expect(path.toString()).toBe(text);
    expect(path.pathText).toBe("/x/y");
    expect(mountDepth(path.rootId)).toBe(2);
    expect(mountChain(path).map((spec) => [spec.source.toString(), spec.providerId])).toEqual([
      ["media:/a.zip", zip],
      ["media:/a.zip//acme-zip.zip:/inner/b.tar", tar],
    ]);
    expect(configuredRootOf(path)).toBe("media");
    expect(p("media:/a.zip//acme-zip.zip:/").isRoot).toBe(true);
  });

  it("allow names with colons in the source", () => {
    const path = p("media:/we:ird.zip//acme-zip.zip:/a:b");
    expect(mountChain(path)[0]?.source.name).toBe("we:ird.zip");
    expect(path.name).toBe("a:b");
  });

  it("reject malformed mounted paths", () => {
    for (const text of [
      "media://acme-zip.zip:/x", // a root as source
      "media:/a.zip//acme-zip.zip/x", // no colon after the provider
      "media:/a.zip//zip:/x", // provider without plugin id
      "media:/a.zip//Acme.zip:/x", // invalid provider id
      "media:/a.zip//acme-zip.zip:x", // inner path without leading slash
      "media:/a//b", // empty segment, not a mount
      "BAD:/a.zip//acme-zip.zip:/", // invalid configured root id
    ]) {
      expect(VfsPath.parseWire(text).ok, text).toBe(false);
    }
  });

  it("limit nesting depth", () => {
    let path = p("media:/a.zip");
    for (let depth = 0; depth < MAX_MOUNT_DEPTH; depth += 1) {
      const rootId = unwrap(mountRootId({ source: path, providerId: zip }));
      path = VfsPath.fromSegments(rootId, ["a.zip" as EntryName]);
    }
    expect(mountDepth(path.rootId)).toBe(MAX_MOUNT_DEPTH);
    expect(mountRootId({ source: path, providerId: zip }).ok).toBe(false);
    expect(VfsPath.parseWire(`${path.toString()}//acme-zip.zip:/`).ok).toBe(false);
    expect(mountRootId({ source: p("media:/"), providerId: zip }).ok).toBe(false);
  });

  it("list the lineage through source files up to the configured root", () => {
    const lineage = pathLineage(p("media:/d/a.zip//acme-zip.zip:/x/y")).map(String);
    expect(lineage).toEqual([
      "media:/d/a.zip//acme-zip.zip:/x/y",
      "media:/d/a.zip//acme-zip.zip:/x",
      "media:/d/a.zip//acme-zip.zip:/",
      "media:/d/a.zip",
      "media:/d",
      "media:/",
    ]);
  });

  it("parse either form of root id", () => {
    expect(unwrap(parseRootId("media"))).toBe("media");
    expect(unwrap(parseRootId("media:/a.zip//acme-zip.zip"))).toBe("media:/a.zip//acme-zip.zip");
    expect(parseRootId("media:/a.zip//nope").ok).toBe(false);
    expect(parseRootId("media:/").ok).toBe(false);
  });

  it("round-trip any nesting of valid names (property)", async () => {
    const validName = fc
      .string({ unit: "grapheme", minLength: 1, maxLength: 12 })
      .filter((value) => parseEntryName(value).ok);
    const level = fc.record({
      file: fc.array(validName, { minLength: 1, maxLength: 3 }),
      provider: fc.constantFrom(zip, tar),
    });
    await fc.assert(
      fc.property(
        fc.array(level, { maxLength: 4 }),
        fc.array(validName, { maxLength: 3 }),
        (levels, inner) => {
          let rootId = "media" as RootId;
          for (const { file, provider } of levels) {
            const source = VfsPath.fromSegments(rootId, file as EntryName[]);
            rootId = unwrap(mountRootId({ source, providerId: provider }));
          }
          const path = VfsPath.fromSegments(rootId, inner as EntryName[]);
          const parsed = unwrap(VfsPath.parseWire(path.toString()));
          expect(parsed.equals(path)).toBe(true);
          expect(mountChain(parsed)).toHaveLength(levels.length);
        },
      ),
    );
  });
});
