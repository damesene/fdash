import type { RootDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createTab, DEFAULT_TAB_DEFAULTS, type TabLocation } from "../workspace/workspace-state.ts";
import { allTabsEntries } from "./all-tabs.ts";

const roots: RootDto[] = [
  { path: { rootId: "media", segments: [] }, label: "media", capabilities: {} as never },
];

const tab = (id: string, location: TabLocation, locked = false) => ({
  ...createTab(id, location, DEFAULT_TAB_DEFAULTS),
  locked,
});

describe("allTabsEntries (the All tabs menu)", () => {
  it("lists the tabs in order, named as the strip names them, the active and locked ones marked", () => {
    const entries = allTabsEntries(
      [
        tab("a", null),
        tab("b", { rootId: "media", segments: ["x", "audio"] }, true),
        tab("c", { rootId: "media", segments: ["y", "audio"] }),
      ],
      "c",
      { roots, rootsLabel: "Roots" },
    );
    expect(entries.map((entry) => [entry.id, entry.icon, entry.active, entry.locked])).toEqual([
      ["a", "roots", false, false],
      ["b", "locked", false, true],
      ["c", "folder", true, false],
    ]);
    expect(entries[0]?.title).toBe("Roots");
    expect(entries[1]?.title).not.toBe(entries[2]?.title);
  });
});
