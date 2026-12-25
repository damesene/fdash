import { createTab, DEFAULT_TAB_DEFAULTS } from "@fdash-app/web-core";
import { tabKindIds, tabWithoutListing } from "@fdash-app/web-core/testing";
import { describe, expect, it } from "vitest";
import { contentOf, TAB_CONTENTS } from "./tab-contents.ts";

describe("the contents of tabs", () => {
  it("hold one for every kind web-core has, and no other", () => {
    expect(Object.keys(TAB_CONTENTS).sort()).toEqual([...tabKindIds()].sort());
  });

  it("answer a tab's content and refuse a kind without one", () => {
    expect(contentOf(createTab("t", null, DEFAULT_TAB_DEFAULTS))).toBe(TAB_CONTENTS.folder);
    expect(() => contentOf(tabWithoutListing("p", { rootId: "media", segments: [] }))).toThrow("No content");
  });
});
