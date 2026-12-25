import { describe, expect, it } from "vitest";
import { cursorRow, withParentRow } from "../../listing/listing-view.ts";
import { PARENT_ROW_NAME } from "../../listing/parent-row-name.ts";
import { newFolderData } from "../../tab-kinds/folder/index.ts";
import { DEFAULT_TAB_DEFAULTS } from "../../workspace/workspace-state.ts";
import { filterEnter, queryLeavesParentRow } from "./filter-keys.ts";

const docs = { rootId: "media", segments: ["docs"] };
const [parent] = withParentRow([], docs);
const entry = parent === undefined ? undefined : { ...parent, name: "a.txt", kind: "file" as const };

describe("the keys of the filter input", () => {
  it("open the row under the cursor with Enter, never on coarse input", () => {
    expect(filterEnter("fine", entry, "a")).toBe("open");
    expect(filterEnter("coarse", entry, "a")).toBe("list");
    expect(filterEnter("coarse", undefined, "a")).toBe("list");
  });

  it("do nothing with Enter when nothing matches, so the folder is not left", () => {
    expect(filterEnter("fine", parent, "zz")).toBe("nothing");
    expect(filterEnter("fine", undefined, "zz")).toBe("nothing");
    // Without a query the input narrows nothing: the parent row opens as in the list.
    expect(filterEnter("fine", parent, " ")).toBe("open");
  });

  it("take the cursor off the parent row once a query is typed", () => {
    const at = (cursor: string | null) => newFolderData(docs, DEFAULT_TAB_DEFAULTS, cursor);
    expect(queryLeavesParentRow(at(PARENT_ROW_NAME), "a")).toBe(true);
    expect(queryLeavesParentRow(at(PARENT_ROW_NAME), " ")).toBe(false);
    expect(queryLeavesParentRow(at("a.txt"), "a")).toBe(false);
    expect(queryLeavesParentRow(at(null), "a")).toBe(false);
    // An unset cursor is on the first entry shown, on the parent row only when it is alone.
    if (parent !== undefined && entry !== undefined) {
      expect(cursorRow([parent, entry], null)).toBe(entry);
      expect(cursorRow([parent], null)).toBe(parent);
    }
  });
});
