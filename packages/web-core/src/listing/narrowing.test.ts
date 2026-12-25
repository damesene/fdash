import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { newFolderData } from "../tab-kinds/folder/index.ts";
import { DEFAULT_TAB_DEFAULTS, type EntryNameDto } from "../workspace/workspace-state.ts";
import { entryRows, withParentRow } from "./listing-view.ts";
import { type ListingNarrowing, narrowingChange, narrowView } from "./narrowing.ts";

const folder = { rootId: "media", segments: ["docs"] };
const rows = withParentRow(
  entryRows(
    ["alpha", "beta", "gamma", "delta"].map(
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
const containing = (text: string): ListingNarrowing => ({
  keeps: (row) => row.displayName.includes(text),
  serverFilter: text,
});
const shownWith = (selection: readonly EntryNameDto[], cursor: EntryNameDto | null) => ({
  ...newFolderData(folder, DEFAULT_TAB_DEFAULTS, cursor),
  selection,
});

describe("a narrowed view", () => {
  it("keeps the parent row and the rows the narrowing keeps, in view order", () => {
    expect(narrowView(rows, containing("ta")).map((row) => row.name)).toEqual(["..", "beta", "delta"]);
  });

  it("unmarks what it hides and keeps the marks of what it shows (owner's rule)", () => {
    // Mark three, narrow so one hides: two stay marked.
    const shown = narrowView(rows, containing("a"));
    const marked = shownWith(["alpha", "beta", "gamma"], "alpha");
    expect(narrowingChange(marked, shown)).toEqual({ unmark: [], cursor: undefined });
    const fewer = narrowView(rows, containing("ta"));
    expect(narrowingChange(marked, fewer)).toEqual({ unmark: ["alpha", "gamma"], cursor: "beta" });
  });

  it("leaves the cursor on its row while shown, else puts it on the first shown row", () => {
    const shown = narrowView(rows, containing("ta"));
    expect(narrowingChange(shownWith([], "delta"), shown).cursor).toBeUndefined();
    expect(narrowingChange(shownWith([], "gamma"), shown).cursor).toBe("beta");
    expect(narrowingChange(shownWith([], null), shown).cursor).toBeUndefined();
    // Nothing matches: the cursor goes to the parent row, the only row left.
    expect(narrowingChange(shownWith([], "gamma"), narrowView(rows, containing("zz"))).cursor).toBe("..");
  });
});
