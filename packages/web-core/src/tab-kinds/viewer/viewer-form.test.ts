import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../../workspace/workspace.ts";
import { createWorkspace } from "../../workspace/workspace-state.ts";
import { coversWindow, offersFullWindow, tabsOnScreen } from "./viewer-form.ts";
import { withViewer } from "./viewer-kind.ts";

const folders = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] });
const viewer = workspaceReducer(folders, {
  type: "setTabKind",
  tabId: "a",
  kind: withViewer({
    viewerId: "text.text",
    path: { rootId: "media", segments: ["a.txt"] },
    opener: null,
    state: null,
  }),
});

describe("where a viewer is shown", () => {
  it("covers the window only in the dual layout, while it is the active tab and the form is chosen", () => {
    expect([offersFullWindow("dual"), offersFullWindow("single")]).toEqual([true, false]);
    expect(coversWindow("dual", viewer, true)).toBe(true);
    expect(coversWindow("dual", viewer, false)).toBe(false);
    expect(coversWindow("single", viewer, true)).toBe(false);
    expect(coversWindow("dual", folders, true)).toBe(false);
  });

  it("leaves the tabs on screen that are not covered", () => {
    const ids = (...at: Parameters<typeof tabsOnScreen>) => tabsOnScreen(...at).map((tab) => tab.id);
    expect(ids("dual", viewer, false)).toEqual(["a", "b"]);
    expect(ids("dual", viewer, true)).toEqual(["a"]);
    expect(ids("single", viewer, false)).toEqual(["a"]);
  });
});
