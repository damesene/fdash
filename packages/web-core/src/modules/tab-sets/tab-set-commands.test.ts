import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { tabSetCommands } from "./tab-set-commands.ts";
import type { TabSetContent } from "./tab-set-content.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };

function setup(location: VfsPathDto | null = movies) {
  const saved: TabSetContent[] = [];
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of tabSetCommands({
    sets: () => [{ id: "s1", value: { name: "Work", panels: [[music], [movies]] } }],
    save: (content) => void saved.push(content),
  })) {
    registry.register(command);
  }
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  if (location !== null) workspace = workspaceReducer(workspace, { type: "navigate", location });
  let next = 0;
  const context = (targetItem?: string): BrowseContext => ({
    workspace,
    dispatch: (action: WorkspaceAction) => {
      workspace = workspaceReducer(workspace, action);
    },
    newTabId: () => `n${++next}`,
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () => [],
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    ...(targetItem === undefined ? {} : { targetItem }),
  });
  return { registry, context, saved, workspace: () => workspace };
}

describe("the tab sets module's commands", () => {
  it("save the folders of the open tabs, and need one", async () => {
    const empty = setup(null);
    expect(empty.registry.isEnabled("tabSet.save", empty.context())).toBe(false);
    const { registry, context, saved } = setup();
    await registry.execute("tabSet.save", context());
    expect(saved).toEqual([{ panels: [[movies], []] }]);
  });

  it("open the saved set the command names", async () => {
    const { registry, context, workspace } = setup();
    expect(registry.isEnabled("tabSet.open", context())).toBe(false);
    expect(registry.isEnabled("tabSet.open", context("s1"))).toBe(true);
    await registry.execute("tabSet.open", context("s1"));
    expect(workspace().panels.map((panel) => panel.tabs.map((tab) => tab.location))).toEqual([
      [music],
      [movies],
    ]);
  });
});
