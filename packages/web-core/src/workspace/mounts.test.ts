import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { mountsInUse } from "./mounts.ts";
import { workspaceReducer } from "./workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  folderOf,
  type WorkspaceAction,
} from "./workspace-state.ts";

const defaults = DEFAULT_TAB_DEFAULTS;
const zip: VfsPathDto = { rootId: "media", segments: ["Photos", "a.zip"] };
const zipRoot: VfsPathDto = {
  rootId: "media",
  mount: { source: zip, providerId: "archive-zip.zip" },
  segments: [],
};
const inZip: VfsPathDto = { ...zipRoot, segments: ["docs"] };
const innerRoot: VfsPathDto = {
  rootId: "media",
  mount: { source: { ...zipRoot, segments: ["inner.zip"] }, providerId: "archive-zip.zip" },
  segments: [],
};
const other: VfsPathDto = { rootId: "media", segments: ["Movies"] };

function workspace(...actions: WorkspaceAction[]) {
  return actions.reduce(workspaceReducer, createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }));
}

describe("mounts in the workspace", () => {
  it("reports each location inside a mount once, outside locations not", () => {
    const state = workspace(
      { type: "navigate", location: inZip },
      { type: "openTab", panel: 0, id: "l2", location: other, defaults },
      { type: "openTab", panel: 1, id: "r2", location: inZip, defaults },
      { type: "openTab", panel: 1, id: "r3", location: innerRoot, defaults },
    );
    expect(mountsInUse(state)).toEqual([inZip, innerRoot]);
    expect(mountsInUse(workspace())).toEqual([]);
  });

  it("moves tabs in a closed mount, also nested ones, to the folder holding the archive", () => {
    const state = workspace(
      { type: "navigate", location: inZip },
      { type: "openTab", panel: 1, id: "r2", location: innerRoot, defaults },
      { type: "openTab", panel: 1, id: "r3", location: other, defaults },
    );
    const left = workspaceReducer(state, { type: "leaveMounts", roots: [zipRoot] });
    expect(left.panels[0].tabs[0]).toMatchObject({
      kindData: { location: { rootId: "media", segments: ["Photos"] }, cursor: "a.zip" },
    });
    expect(left.panels[1].tabs.map(folderOf)).toEqual([
      null,
      { rootId: "media", segments: ["Photos"] },
      other,
    ]);
    expect(
      activeTab(workspaceReducer(state, { type: "leaveMounts", roots: [{ ...zipRoot, rootId: "x" }] })),
    ).toBe(activeTab(state));
  });
});
