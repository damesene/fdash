import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseEntryName } from "./entry-name.ts";
import type { RootId } from "./ids.ts";
import { pathContains, pathKey } from "./path-key.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const segment = fc.stringMatching(/^[A-Za-z0-9._-]{1,8}$/).filter((s) => s !== "." && s !== "..");
const path = fc.array(segment, { maxLength: 4 }).map((segments) =>
  VfsPath.fromSegments(
    "r" as RootId,
    segments.map((s) => unwrap(parseEntryName(s))),
  ),
);

describe("pathKey and pathContains", () => {
  it("are exact on case-sensitive roots, matching VfsPath", async () => {
    await fc.assert(
      fc.asyncProperty(path, path, async (a, b) => {
        expect(pathContains(a, b, true)).toBe(a.contains(b));
        expect(pathKey(a, true) === pathKey(b, true)).toBe(a.equals(b));
        await Promise.resolve();
      }),
    );
  });

  it("ignore case on case-insensitive roots", async () => {
    await fc.assert(
      fc.asyncProperty(path, path, async (a, b) => {
        const upper = unwrap(VfsPath.parse("r" as RootId, a.pathText.toUpperCase()));
        expect(pathKey(upper, false)).toBe(pathKey(a, false));
        expect(pathContains(upper, a, false)).toBe(true);
        if (a.contains(b)) expect(pathContains(upper, b, false)).toBe(true);
        await Promise.resolve();
      }),
    );
  });
});
