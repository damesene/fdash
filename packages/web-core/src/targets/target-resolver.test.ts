import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { workspaceReducer } from "../workspace/workspace.ts";
import { createWorkspace, DEFAULT_TAB_DEFAULTS } from "../workspace/workspace-state.ts";
import { resolveTransferTarget } from "./target-resolver.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const out: VfsPathDto = { rootId: "media", segments: ["out"] };

function workspace() {
  let state = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  state = workspaceReducer(state, { type: "navigate", location: docs });
  state = workspaceReducer(state, {
    type: "openTab",
    panel: 1,
    id: "r2",
    location: out,
    defaults: DEFAULT_TAB_DEFAULTS,
  });
  return workspaceReducer(state, { type: "focusPanel", panel: 0 });
}

describe("TargetResolver", () => {
  it("targets the active tab of the other panel in the dual layout", () => {
    expect(resolveTransferTarget(workspace(), "dual")).toEqual({
      kind: "folder",
      panel: 1,
      tabId: "r2",
      dir: out,
    });
    const fromRight = workspaceReducer(workspace(), { type: "focusPanel", panel: 1 });
    expect(resolveTransferTarget(fromRight, "dual")).toEqual({
      kind: "folder",
      panel: 0,
      tabId: "l1",
      dir: docs,
    });
  });

  it("asks in the single layout and when the other side shows no folder", () => {
    expect(resolveTransferTarget(workspace(), "single")).toEqual({ kind: "ask", reason: "singleLayout" });
    const overview = workspaceReducer(workspace(), { type: "activateTab", tabId: "r1" });
    const back = workspaceReducer(overview, { type: "focusPanel", panel: 0 });
    expect(resolveTransferTarget(back, "dual")).toEqual({ kind: "ask", reason: "noFolderOpposite" });
  });
});
