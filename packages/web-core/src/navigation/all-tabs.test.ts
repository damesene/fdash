import type { RootDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { allTabsEntries } from "./all-tabs.ts";

const roots: RootDto[] = [
  { path: { rootId: "media", segments: [] }, label: "media", capabilities: {} as never },
];

describe("allTabsEntries (the All tabs menu)", () => {
  it("lists the tabs in order, named as the strip names them, the active and locked ones marked", () => {
    const entries = allTabsEntries(
      [
        { id: "a", location: null, locked: false },
        { id: "b", location: { rootId: "media", segments: ["x", "audio"] }, locked: true },
        { id: "c", location: { rootId: "media", segments: ["y", "audio"] }, locked: false },
      ],
      "c",
      roots,
      "Roots",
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
