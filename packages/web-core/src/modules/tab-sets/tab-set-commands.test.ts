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
import { type StoredTabSet, tabSetCommands } from "./tab-set-commands.ts";
import type { TabSetContent } from "./tab-set-content.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };

const work: StoredTabSet = { id: "s1", value: { name: "Work", panels: [[music], [movies]] } };

function setup(location: VfsPathDto | null = movies, sets: readonly StoredTabSet[] = [work]) {
  const saved: TabSetContent[] = [];
  const told: string[] = [];
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of tabSetCommands({
    sets: () => sets,
    save: (content) => void saved.push(content),
    openMenu: () => void told.push("menu"),
    opened: (set) => void told.push(`opened ${set.value.name}`),
    added: (set, count) => void told.push(`added ${count} of ${set.value.name}`),
    restored: () => void told.push("restored"),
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
  return {
    registry,
    context,
    saved,
    told,
    workspace: () => workspace,
    dispatch: (action: WorkspaceAction) => {
      workspace = workspaceReducer(workspace, action);
    },
  };
}

describe("the tab sets module's commands", () => {
  it("are listed with the tabs on the keyboard shortcuts page", () => {
    expect(
      setup()
        .registry.all()
        .map((command) => command.shortcutGroup),
    ).toEqual(Array.from({ length: 5 }, () => "tabs"));
  });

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

  it("keep locked tabs when a set opens, and Undo restores the tabs before it once", async () => {
    const { registry, context, workspace, dispatch, told } = setup();
    dispatch({ type: "setLocked", tabId: "l1", locked: true });
    const before = workspace();
    expect(registry.isEnabled("tabSet.undo", context())).toBe(false);
    await registry.execute("tabSet.open", context("s1"));
    expect(workspace().panels.map((panel) => panel.tabs.map((tab) => tab.location))).toEqual([
      [movies, music],
      [movies],
    ]);
    expect(workspace().panels[0].tabs[0]?.id).toBe("l1");
    expect(registry.isEnabled("tabSet.undo", context())).toBe(true);
    await registry.execute("tabSet.undo", context());
    expect(workspace()).toEqual(before);
    expect(registry.isEnabled("tabSet.undo", context())).toBe(false);
    expect(told).toEqual(["opened Work", "restored"]);
  });

  it("add a set's tabs behind the shown one, skipping folders open in the panel", async () => {
    const { registry, context, workspace, told } = setup(music);
    await registry.execute("tabSet.add", context("s1"));
    expect(workspace().panels.map((panel) => panel.tabs.map((tab) => tab.location))).toEqual([
      [music],
      [null, movies],
    ]);
    expect(workspace().panels[1].activeTabId).toBe("r1");
    expect(workspace().activePanel).toBe(0);
    await registry.execute("tabSet.add", context("s1"));
    expect(told).toEqual(["added 1 of Work", "added 0 of Work"]);
    expect(registry.isEnabled("tabSet.add", context())).toBe(false);
  });

  it("open the menu of the saved sets only when there is one", async () => {
    expect(setup(movies, []).registry.isEnabled("tabSet.choose", setup(movies, []).context())).toBe(false);
    const { registry, context, told } = setup();
    await registry.execute("tabSet.choose", context());
    expect(told).toEqual(["menu"]);
  });
});
