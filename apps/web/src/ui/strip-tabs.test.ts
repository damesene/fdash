import type { RootDto } from "@fdash-app/contracts";
import { createTab, DEFAULT_TAB_DEFAULTS } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { stripTabs } from "./strip-tabs.ts";

const roots: readonly RootDto[] = [
  { path: { rootId: "media", segments: [] }, label: "Media", capabilities: {} as never },
];

describe("the tabs of a strip", () => {
  it("draw the drive for the roots overview and the name for a folder", () => {
    const tabs = [
      createTab("a", null, DEFAULT_TAB_DEFAULTS),
      createTab("b", { rootId: "media", segments: ["Movies"] }, DEFAULT_TAB_DEFAULTS),
    ];
    const [overview, folder] = stripTabs(tabs, roots, "Roots", (id) => id === "b");
    expect(overview).toMatchObject({ id: "a", text: "Roots", icon: "root", closable: false });
    expect(folder).toMatchObject({ id: "b", text: "Movies", closable: true });
    expect(folder).not.toHaveProperty("icon");
  });
});
