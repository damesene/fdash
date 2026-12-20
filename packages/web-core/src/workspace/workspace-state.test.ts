import { describe, expect, it } from "vitest";
import { workspaceReducer } from "./workspace.ts";
import { allTabs, createWorkspace, findTab, panelOf } from "./workspace-state.ts";

const workspace = workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }), {
  type: "duplicateTab",
  tabId: "a",
  id: "c",
});

describe("tabs of both panels", () => {
  it("lists the first panel's tabs, then the second's", () => {
    expect(allTabs(workspace).map((tab) => tab.id)).toEqual(["a", "c", "b"]);
  });

  it("finds a tab by id in either panel, and its panel", () => {
    expect(findTab(workspace, "b")?.id).toBe("b");
    expect(panelOf(workspace, "b")).toBe(1);
    expect(findTab(workspace, "x")).toBeUndefined();
    expect(panelOf(workspace, "x")).toBeUndefined();
  });
});
