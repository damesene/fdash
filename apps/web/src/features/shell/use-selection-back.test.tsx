// @vitest-environment happy-dom

import {
  activeFolder,
  activeTab,
  backEndsSelection,
  createWorkspace,
  type Layout,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash-app/web-core";
import { folderIn } from "@fdash-app/web-core/testing";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSelectionBack } from "./use-selection-back.ts";

afterEach(cleanup);

/** Back entries that record what the hook asks of them. */
function fakeBackEntries() {
  const entries: { onBack: () => void; removed: boolean }[] = [];
  const live = () => entries.filter((entry) => !entry.removed);
  return {
    backEntries: {
      pushBackEntry: (onBack: () => void) => {
        const entry = { onBack, removed: false };
        entries.push(entry);
        return () => {
          entry.removed = true;
        };
      },
    },
    liveBackEntries: live,
    /** The user goes back: the newest entry is used. */
    goBack() {
      const entry = live().at(-1);
      if (entry === undefined) return;
      entry.removed = true;
      entry.onBack();
    },
  };
}

const base = workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }), {
  type: "navigate",
  location: { rootId: "work", segments: [] },
});
const selecting: WorkspaceState = workspaceReducer(base, { type: "select", names: ["src"], mode: "replace" });
/** What the app shell passes: whether back ends selection in this layout and workspace. */
const wanted = (layout: Layout, workspace: WorkspaceState) =>
  backEndsSelection(layout, activeFolder(workspace));

describe("useSelectionBack", () => {
  it("adds a back entry in selection mode that clears the selection when used (W-11)", () => {
    const fake = fakeBackEntries();
    const run: string[] = [];
    renderHook(() =>
      useSelectionBack(fake.backEntries, wanted("single", selecting), (id) => void run.push(id)),
    );
    expect(fake.liveBackEntries()).toHaveLength(1);
    fake.goBack();
    expect(run).toEqual(["selection.clear"]);
  });

  it("removes the entry when selection mode ends another way, leaving none behind", () => {
    const fake = fakeBackEntries();
    const { rerender } = renderHook(
      ({ workspace }) => useSelectionBack(fake.backEntries, wanted("single", workspace), () => undefined),
      { initialProps: { workspace: selecting } },
    );
    expect(fake.liveBackEntries()).toHaveLength(1);
    rerender({ workspace: base });
    expect(folderIn(activeTab(base)).selection).toEqual([]);
    expect(fake.liveBackEntries()).toHaveLength(0);
  });

  it("adds none in the dual layout or outside selection mode", () => {
    const fake = fakeBackEntries();
    renderHook(() => useSelectionBack(fake.backEntries, wanted("dual", selecting), () => undefined));
    renderHook(() => useSelectionBack(fake.backEntries, wanted("single", base), () => undefined));
    expect(fake.liveBackEntries()).toHaveLength(0);
  });
});
