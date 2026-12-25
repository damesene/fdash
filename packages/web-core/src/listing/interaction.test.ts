import type { EntryDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { newFolderData } from "../tab-kinds/folder/index.ts";
import { DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { clickRow } from "./interaction.ts";
import { entryRows } from "./listing-view.ts";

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
const shown = newFolderData(folder, DEFAULT_TAB_DEFAULTS, "beta");

describe("clicks", () => {
  it("selects the clicked row, toggles with Ctrl and selects a range with Shift", () => {
    expect(clickRow(shown, rows, 0, { toggle: false, range: false })).toEqual([
      { type: "select", names: ["alpha"], mode: "replace" },
      { type: "setCursor", name: "alpha" },
    ]);
    expect(clickRow(shown, rows, 2, { toggle: true, range: false })[0]).toEqual({
      type: "select",
      names: ["bravo"],
      mode: "toggle",
    });
    expect(clickRow(shown, rows, 3, { toggle: false, range: true })[0]).toEqual({
      type: "select",
      names: ["beta", "bravo", "charlie"],
      mode: "replace",
    });
  });

  it("anchors a Shift range at the first row when there is no cursor yet", () => {
    expect(clickRow({ ...shown, cursor: null }, rows, 1, { toggle: false, range: true })[0]).toEqual({
      type: "select",
      names: ["alpha", "beta"],
      mode: "replace",
    });
  });

  it("only moves the cursor in the roots overview", () => {
    expect(clickRow({ ...shown, location: null }, rows, 1, { toggle: false, range: true })).toEqual([
      { type: "setCursor", name: "beta" },
    ]);
  });
});
