import type { EntryDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { createTab, DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { clickRow, typeInQuickSearch } from "./interaction.ts";
import { entryRows, nameCollator } from "./listing-view.ts";

const folder = { rootId: "media", segments: ["Movies"] };
const rows = entryRows(
  ["alpha", "beta", "bravo", "charlie"].map(
    (name): EntryDto => ({
      path: { ...folder, segments: [...folder.segments, name] },
      displayName: name,
      kind: "file",
      size: 1,
      mtimeMs: 0,
      isHidden: false,
    }),
  ),
);
const collator = nameCollator("en");
const tab = { ...createTab("t", folder, DEFAULT_TAB_DEFAULTS), cursor: "beta" };

describe("quick search", () => {
  it("starts after the cursor and keeps a longer query on the current row", () => {
    const first = typeInQuickSearch(null, "b", rows, "beta", collator);
    expect(first).toEqual({ state: { query: "b" }, cursor: "bravo" });
    const longer = typeInQuickSearch(first.state, "r", rows, "bravo", collator);
    expect(longer).toEqual({ state: { query: "br" }, cursor: "bravo" });
    expect(typeInQuickSearch(longer.state, "x", rows, "bravo", collator).cursor).toBeNull();
  });
});

describe("clicks", () => {
  it("selects the clicked row, toggles with Ctrl and selects a range with Shift", () => {
    expect(clickRow(tab, rows, 0, { toggle: false, range: false })).toEqual([
      { type: "select", names: ["alpha"], mode: "replace" },
      { type: "setCursor", name: "alpha" },
    ]);
    expect(clickRow(tab, rows, 2, { toggle: true, range: false })[0]).toEqual({
      type: "select",
      names: ["bravo"],
      mode: "toggle",
    });
    expect(clickRow(tab, rows, 3, { toggle: false, range: true })[0]).toEqual({
      type: "select",
      names: ["beta", "bravo", "charlie"],
      mode: "replace",
    });
  });

  it("anchors a Shift range at the first row when there is no cursor yet", () => {
    expect(clickRow({ ...tab, cursor: null }, rows, 1, { toggle: false, range: true })[0]).toEqual({
      type: "select",
      names: ["alpha", "beta"],
      mode: "replace",
    });
  });

  it("only moves the cursor in the roots overview", () => {
    expect(clickRow({ ...tab, location: null }, rows, 1, { toggle: false, range: true })).toEqual([
      { type: "setCursor", name: "beta" },
    ]);
  });
});
