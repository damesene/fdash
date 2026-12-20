// @vitest-environment happy-dom
import {
  activeTab,
  backEndsSelection,
  createWorkspace,
  type Layout,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash/web-core";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { useSelectionBack } from "./use-selection-back.ts";

afterEach(cleanup);

const base = workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }), {
  type: "navigate",
  location: { rootId: "work", segments: [] },
});
const selecting: WorkspaceState = workspaceReducer(base, { type: "select", names: ["src"], mode: "replace" });
/** What the app shell passes: whether back ends selection in this layout and workspace. */
const wanted = (layout: Layout, workspace: WorkspaceState) => backEndsSelection(layout, activeTab(workspace));

describe("useSelectionBack", () => {
  it("adds a back entry in selection mode that clears the selection when used (W-11)", () => {
    const fake = fakePlatform();
    const run: string[] = [];
    renderHook(() => useSelectionBack(fake.platform, wanted("single", selecting), (id) => void run.push(id)));
    expect(fake.liveBackEntries()).toHaveLength(1);
    fake.goBack();
    expect(run).toEqual(["selection.clear"]);
  });

  it("removes the entry when selection mode ends another way, leaving none behind", () => {
    const fake = fakePlatform();
    const { rerender } = renderHook(
      ({ workspace }) => useSelectionBack(fake.platform, wanted("single", workspace), () => undefined),
      { initialProps: { workspace: selecting } },
    );
    expect(fake.liveBackEntries()).toHaveLength(1);
    rerender({ workspace: base });
    expect(activeTab(base).selection).toEqual([]);
    expect(fake.liveBackEntries()).toHaveLength(0);
  });

  it("adds none in the dual layout or outside selection mode", () => {
    const fake = fakePlatform();
    renderHook(() => useSelectionBack(fake.platform, wanted("dual", selecting), () => undefined));
    renderHook(() => useSelectionBack(fake.platform, wanted("single", base), () => undefined));
    expect(fake.liveBackEntries()).toHaveLength(0);
  });
});
