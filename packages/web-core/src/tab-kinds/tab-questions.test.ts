import { describe, expect, it } from "vitest";
import { DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { FOLDER_KIND } from "./folder/folder-kind.ts";
import { newFolderData } from "./folder/index.ts";
import { TAB_KINDS } from "./registry.ts";
import type { DecodeContext, KindTab, TabPlace } from "./tab-kind.ts";
import { copiedKind, decodeKind, encodeKind } from "./tab-questions.ts";
import { VIEWER_KIND } from "./viewer/viewer-kind.ts";

/** Data of every kind as a tab holds it while the app runs; a new kind adds its line. */
const SAMPLES: Readonly<Record<string, unknown>> = {
  [FOLDER_KIND.id]: newFolderData(
    { rootId: "media", segments: ["Movies", { bytes: "/w==" }] },
    { sort: { key: "size", dir: "desc" }, viewMode: "compact", showHidden: true },
    "Alien",
  ),
  [VIEWER_KIND.id]: {
    viewerId: "text-viewer.text",
    path: { rootId: "media", segments: ["Docs", "a.txt"] },
    opener: "tab-7",
    state: { page: 3 },
  },
};

/** Tab "tab-7" is stored at place 1 of the left panel and gets the same id again. */
const placeOf = (tabId: string): TabPlace | null => (tabId === "tab-7" ? { panel: 0, index: 1 } : null);
const read: DecodeContext = {
  defaults: DEFAULT_TAB_DEFAULTS,
  tabAt: ({ panel, index }) => (panel === 0 && index === 1 ? "tab-7" : undefined),
};

describe("the stored form of every kind", () => {
  it("reads back what it stored, as plain JSON", () => {
    expect(Object.keys(SAMPLES)).toEqual([...TAB_KINDS.keys()]);
    for (const [kindId, kindData] of Object.entries(SAMPLES)) {
      const tab: KindTab = { kindId, kindData };
      const stored = JSON.parse(JSON.stringify(encodeKind(tab, placeOf))) as Record<string, unknown>;
      expect(decodeKind(stored, read)).toEqual(tab);
    }
  });

  it("is refused in another version, damaged or of an unknown kind", () => {
    for (const [kindId, kindData] of Object.entries(SAMPLES)) {
      const stored = { ...encodeKind({ kindId, kindData }, placeOf) };
      for (const bad of [{ dataVersion: 99 }, { dataVersion: undefined }, { data: 5 }, { kind: "gone" }]) {
        expect(decodeKind({ ...stored, ...bad }, read)).toBeUndefined();
      }
    }
  });
});

describe("a copy of a folder tab", () => {
  it("has the place, cursor and view options, with nothing marked and no history", () => {
    const folder = newFolderData(null, DEFAULT_TAB_DEFAULTS, "media");
    const used = { ...folder, selection: ["x"], history: { back: [null], forward: [] } };
    expect(copiedKind({ kindId: FOLDER_KIND.id, kindData: used }).kindData).toEqual(folder);
  });
});
