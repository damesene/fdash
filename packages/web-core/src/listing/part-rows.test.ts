import type { EntryDto, ListingPart } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows } from "./listing-view.ts";
import { partRows } from "./part-rows.ts";

const folder = { rootId: "media", segments: ["docs"] };
const part: ListingPart = {
  type: "part",
  names: ["sub", { bytes: "Zv8=" }, ".hidden", "link"],
  kinds: "dofs",
  sizes: [null, null, 0, null],
  times: [1, 2, 3, 4],
  hidden: [2],
  displayNames: [{ at: 1, name: "f\ufffd" }],
  childCounts: [{ at: 0, count: 7 }],
};

describe("partRows", () => {
  it("makes the rows that the entries of a listing in one piece make", () => {
    const entry = (name: EntryDto["path"]["segments"][number], more: Partial<EntryDto>): EntryDto => ({
      path: { ...folder, segments: [...folder.segments, name] },
      displayName: typeof name === "string" ? name : "f\ufffd",
      kind: "file",
      mtimeMs: 0,
      isHidden: false,
      ...more,
    });
    const expected = entryRows([
      entry("sub", { kind: "directory", mtimeMs: 1, childCount: 7 }),
      entry({ bytes: "Zv8=" }, { kind: "other", mtimeMs: 2 }),
      entry(".hidden", { size: 0, mtimeMs: 3, isHidden: true }),
      entry("link", { kind: "symlink", mtimeMs: 4 }),
    ]);
    const rows = partRows(folder, part) ?? [];
    expect(rows).toHaveLength(expected.length);
    for (const [index, row] of expected.entries()) expect(rows[index]).toMatchObject(row);
  });

  it("gives the same path each time, as caches are keyed by it", () => {
    const row = partRows(folder, part)?.[0];
    expect(row?.path).toBe(row?.path);
  });

  it("refuses columns of different lengths", () => {
    expect(partRows(folder, { ...part, sizes: [1] })).toBeUndefined();
  });
});
