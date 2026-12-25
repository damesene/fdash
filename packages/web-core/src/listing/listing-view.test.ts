import type { EntryDto, RootDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  entryRows,
  extensionOf,
  moveCursor,
  nameCollator,
  rangeNames,
  rootRows,
  rowText,
  selectionSummary,
  viewEntries,
} from "./listing-view.ts";

const collator = nameCollator("en");

function entry(name: string | { bytes: string }, overrides: Partial<EntryDto> = {}): EntryDto {
  const displayName = typeof name === "string" ? name : "bad\\xFF.txt";
  return {
    path: { rootId: "media", segments: [name] },
    displayName,
    kind: "file",
    size: 10,
    mtimeMs: 0,
    isHidden: displayName.startsWith("."),
    ...overrides,
  };
}

const names = (view: readonly { displayName: string }[]) => view.map((e) => e.displayName);
const view = (
  entries: EntryDto[],
  key: "name" | "ext" | "size" | "mtime" = "name",
  dir: "asc" | "desc" = "asc",
) => viewEntries(entryRows(entries), { sort: { key, dir }, showHidden: false, collator });

describe("viewEntries", () => {
  const entries = [
    entry("file10.txt", { size: 5, mtimeMs: 3 }),
    entry("File2.txt", { size: 50, mtimeMs: 1 }),
    entry("b.mkv", { size: 500, mtimeMs: 2 }),
    entry("Zeta", { kind: "directory", size: undefined }),
    entry("alpha", { kind: "directory", size: undefined }),
    entry(".hidden"),
  ];

  it("puts folders first, hides hidden entries and sorts names naturally", () => {
    expect(names(view(entries))).toEqual(["alpha", "Zeta", "b.mkv", "File2.txt", "file10.txt"]);
  });

  it("sorts by size, extension and time, descending keeps folders first", () => {
    expect(names(view(entries, "size", "desc"))).toEqual([
      "Zeta",
      "alpha",
      "b.mkv",
      "File2.txt",
      "file10.txt",
    ]);
    expect(names(view(entries, "ext"))).toEqual(["alpha", "Zeta", "b.mkv", "File2.txt", "file10.txt"]);
    expect(names(view(entries, "mtime"))).toEqual(["alpha", "Zeta", "File2.txt", "b.mkv", "file10.txt"]);
  });

  it("shows hidden entries on request", () => {
    expect(
      viewEntries(entryRows(entries), { sort: { key: "name", dir: "asc" }, showHidden: true, collator }),
    ).toHaveLength(6);
  });

  it("orders names that differ only in ways the collator ignores, and byte names, totally", async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(fc.string({ maxLength: 4 }).filter((s) => s.length > 0)), (list) => {
        const shuffled = [...list.map((n) => entry(n)), entry({ bytes: "Yf8=" })];
        const once = names(view(shuffled));
        expect(names(view([...shuffled].reverse()))).toEqual(once);
      }),
    );
  });
});

describe("extensions", () => {
  it("takes the text after the last dot, not for dot files or folders", () => {
    const [tar, dot, folder] = entryRows([
      entry("a.tar.gz"),
      entry(".bashrc"),
      entry("v1.0", { kind: "directory" }),
    ]);
    expect(tar && extensionOf(tar)).toBe("gz");
    expect(dot && extensionOf(dot)).toBe("");
    expect(folder && extensionOf(folder)).toBe("");
  });
});

describe("roots", () => {
  const capabilities = {
    writable: true,
    caseSensitive: false,
    supportsSymlinks: false,
    supportsPosixPermissions: false,
  };
  const drive = (letter: string, volumeName?: string): RootDto => ({
    path: { rootId: letter, segments: [] },
    label: `${letter.toUpperCase()}:`,
    ...(volumeName === undefined ? {} : { volumeName }),
    capabilities,
  });

  it("keep the name of a drive's volume beside their name and are sorted by the name alone", () => {
    const rows = viewEntries(rootRows([drive("e", "Archive"), drive("d", "data"), drive("c")]), {
      sort: { key: "name", dir: "asc" },
      showHidden: false,
      collator,
    });
    expect(rows.map((row) => [row.displayName, row.secondary])).toEqual([
      ["C:", undefined],
      ["D:", "data"],
      ["E:", "Archive"],
    ]);
    expect(rows.map(rowText)).toEqual(["C:", "D: data", "E: Archive"]);
  });
});

describe("cursor and ranges", () => {
  const list = view([entry("a"), entry("b"), entry("c"), entry("ča"), entry({ bytes: "Yf8=" })]);

  it("moves within the ends and starts at the first entry without a cursor", () => {
    expect(moveCursor(list, null, { by: 1 })).toBe("b");
    expect(moveCursor(list, "gone", { by: 0 })).toBe("a");
    expect(moveCursor(list, "a", { by: -1 })).toBe("a");
    expect(moveCursor(list, "b", { by: 100 })).toEqual(list.at(-1)?.name);
    expect(moveCursor(list, "b", { to: "first" })).toBe("a");
    expect(moveCursor([], null, { by: 1 })).toBeNull();
  });

  it("selects a range in view order in both directions", () => {
    expect(rangeNames(list, "c", "a")).toEqual(["a", "b", { bytes: "Yf8=" }, "c"]);
    expect(rangeNames(list, null, "b")).toEqual(["b"]);
  });

  it("sums selected files", () => {
    const withFolder = view([entry("a"), entry("d", { kind: "directory", size: 4096 })]);
    expect(selectionSummary(withFolder, ["a", "d", "gone"])).toEqual({ count: 2, bytes: 10 });
  });
});
