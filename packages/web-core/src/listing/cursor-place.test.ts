import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { cursorAfterRowsChange } from "./cursor-place.ts";
import { entryRows, type Row, withParentRow } from "./listing-view.ts";

const folder = { rootId: "media", segments: ["docs"] };
const rowsOf = (...names: string[]): readonly Row[] =>
  withParentRow(
    entryRows(
      names.map(
        (name): EntryDto => ({
          path: { ...folder, segments: [...folder.segments, name] },
          displayName: name,
          kind: "file",
          size: 1,
          mtimeMs: 0,
          isHidden: false,
        }),
      ),
    ),
    folder,
  );
const before = rowsOf("a", "b", "c", "d", "e");

describe("the cursor when rows go away (owner decision 2026-12-21)", () => {
  it("goes to the row below its deleted row", () => {
    expect(cursorAfterRowsChange(before, rowsOf("a", "b", "d", "e"), "c")).toBe("d");
  });

  it("skips rows deleted with it and goes to the first one below still there", () => {
    expect(cursorAfterRowsChange(before, rowsOf("a", "e"), "b")).toBe("e");
  });

  it("goes to the nearest row above when nothing below is left", () => {
    expect(cursorAfterRowsChange(before, rowsOf("a", "b"), "d")).toBe("b");
  });

  it("goes above when the rows below went with an earlier delete whose refresh came in the same listing", () => {
    // desktop-jobs.spec.ts: d and e are deleted by one job, c by the next, and one listing
    // refresh reports both; the cursor on c goes to a, above it.
    expect(cursorAfterRowsChange(rowsOf("a", "c", "d", "e"), rowsOf("a"), "c")).toBe("a");
  });

  it("goes to the parent row when every entry is gone", () => {
    expect(cursorAfterRowsChange(before, rowsOf(), "c")).toBe("..");
  });

  it("stays when its row is still there, whatever else was deleted", () => {
    expect(cursorAfterRowsChange(before, rowsOf("a", "e"), "a")).toBeUndefined();
  });

  it("stays without a cursor or a cursor the rows before did not show", () => {
    expect(cursorAfterRowsChange(before, rowsOf("a"), null)).toBeUndefined();
    expect(cursorAfterRowsChange(before, rowsOf("a"), "x")).toBeUndefined();
  });
});
