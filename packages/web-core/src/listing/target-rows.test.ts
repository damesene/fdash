import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows, type Row } from "./listing-view.ts";
import { markedRows, targetRows } from "./target-rows.ts";

const folder = { rootId: "media", segments: ["Music"] };
const entry = (displayName: string): EntryDto => ({
  path: { ...folder, segments: [...folder.segments, displayName] },
  displayName,
  kind: "file",
  mtimeMs: 1000,
  isHidden: false,
});
const bytes = { bytes: "/w==" };
const rows: readonly Row[] = [
  ...entryRows([entry("a"), entry("b"), entry("c")]),
  { ...entryRows([entry("raw")])[0], name: bytes } as Row,
];
const names = (list: readonly Row[]) => list.map((row) => row.name);

describe("targetRows (M4-7: one rule for file commands, Properties and drags)", () => {
  it("takes the marked rows in view order, whatever order they were marked in", () => {
    expect(names(targetRows({ selection: ["c", "a"], cursor: "b" }, rows))).toEqual(["a", "c"]);
    expect(names(markedRows({ selection: ["c", "a"] }, rows))).toEqual(["a", "c"]);
  });

  it("matches names that are not UTF-8 by their bytes", () => {
    expect(names(targetRows({ selection: [{ bytes: "/w==" }], cursor: null }, rows))).toEqual([bytes]);
  });

  it("falls back to the cursor's row, and to the first row without a cursor", () => {
    expect(names(targetRows({ selection: [], cursor: "b" }, rows))).toEqual(["b"]);
    expect(names(targetRows({ selection: [], cursor: null }, rows))).toEqual(["a"]);
    expect(targetRows({ selection: [], cursor: null }, [])).toEqual([]);
  });

  it("takes the cursor's row alone with the menu scope cursor", () => {
    expect(names(targetRows({ selection: ["a", "c"], cursor: "b" }, rows, "cursor"))).toEqual(["b"]);
  });

  it("ignores marked names no longer in the list", () => {
    expect(names(targetRows({ selection: ["gone"], cursor: "b" }, rows))).toEqual(["b"]);
  });
});
