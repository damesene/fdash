import { type EntryDto, MAX_TABS_PER_PANEL, type PluginDto, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/command-registry.ts";
import { FILE_MENU_COMMAND_IDS, type MenuState, menuCommandIds } from "../commands/menus.ts";
import { pluginCommandId } from "../commands/plugin-command-id.ts";
import { entryRows, nameCollator, rootRows, viewEntries, withParentRow } from "../listing/listing-view.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { pageData } from "../tab-kinds/index.ts";
import { fakeBrowseContext, folderIn } from "../testing/index.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import {
  opensTab,
  type PluginCall,
  type PluginCommandContext,
  pluginCommands,
  pluginMenuCommandIds,
  runPluginCommand,
} from "./plugin-commands.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };

const plugin = (id: string, status: PluginDto["status"] = "enabled"): PluginDto => ({
  id,
  name: id,
  version: "1.0.0",
  source: "builtin",
  status,
  permissions: { fs: "read", network: [] },
  commands: [
    { id: `${id}.run`, title: `Run ${id}`, placements: ["contextMenu", "palette"], keys: [] },
    { id: `${id}.palette`, title: "Only in the palette", placements: ["palette"], keys: [] },
  ],
});

it("knows which commands open a tab: those of a page or a screen that is there", () => {
  const command = (id: string, page?: string) => ({
    id,
    title: id,
    placements: [],
    keys: [],
    ...(page === undefined ? {} : { page }),
  });
  const shelve: PluginDto = {
    ...plugin("shelve"),
    commands: [command("open", "main"), command("look"), command("lost", "gone")],
    screens: [{ id: "main", title: "Shelve" }],
  };
  const opens = (commandId: string) => opensTab([shelve], { pluginId: "shelve", commandId });
  expect(["open", "look", "lost", "unknown"].map(opens)).toEqual([true, false, false, false]);
  expect(opensTab([], { pluginId: "shelve", commandId: "open" })).toBe(false);
});

function entry(name: string): EntryDto {
  return {
    path: { ...docs, segments: ["docs", name] },
    displayName: name,
    kind: "file",
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  };
}

function setup(invoke = true) {
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const dispatch = (action: Parameters<typeof workspaceReducer>[1]) => {
    workspace = workspaceReducer(workspace, action);
  };
  const calls: PluginCall[] = [];
  const context = (): PluginCommandContext => ({
    ...fakeBrowseContext({
      workspace,
      dispatch,
      rowsOf: (panel) => {
        const location = folderIn(workspace.panels[panel].tabs[0]).location ?? null;
        if (location === null) return rootRows([]);
        const view = viewEntries(entryRows(["a.txt", "b.txt", "c.zip"].map(entry)), {
          sort: { key: "name", dir: "asc" },
          showHidden: false,
          collator: nameCollator("en"),
        });
        return withParentRow(view, location);
      },
    }),
    isWritable: () => true,
    requestAction: () => undefined,
    ...(invoke ? { invokePluginCommand: (call: PluginCall) => void calls.push(call) } : {}),
  });
  return { context, dispatch, calls };
}

describe("a plugin command that names a page", () => {
  const organizer = (mobile: boolean): PluginDto => ({
    ...plugin("organizer"),
    commands: [
      {
        id: "organizer.open",
        title: "Organize",
        placements: ["contextMenu"],
        keys: [],
        page: "organizer.main",
      },
    ],
    pages: [{ id: "organizer.main", title: "Organizer", page: "ui/index.html", mobile }],
  });

  it("opens the page in a tab with what is marked, and does not ask the core", () => {
    const { context, dispatch, calls } = setup();
    const [command] = pluginCommands([organizer(false)]);
    expect(command?.isEnabled?.(context())).toBe(false);
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "select", names: ["a.txt", "c.zip"], mode: "add" });
    expect(command?.isEnabled?.(context())).toBe(true);
    void command?.run(context());
    expect(calls).toEqual([]);
    const data = pageData(activeTab(context().workspace));
    expect(data).toMatchObject({ pageId: "organizer.main", title: "Organizer", folder: docs });
    expect(data?.files).toEqual(
      ["a.txt", "c.zip"].map((name) => ({
        path: { ...docs, segments: ["docs", name] },
        displayName: name,
        kind: "file",
      })),
    );
  });

  it("opens the page for a page of the plugin that asks, or says why not", () => {
    const { context, dispatch, calls } = setup();
    dispatch({ type: "navigate", location: docs });
    const call = { pluginId: "organizer", commandId: "organizer.open" };
    const run = (changes: Partial<PluginCommandContext> = {}) =>
      runPluginCommand({ ...context(), ...changes }, [organizer(false)], call, [], null);
    expect(run({ input: "coarse" })).toMatchObject({ code: "UNSUPPORTED" });
    expect(run()).toBeNull();
    expect(pageData(activeTab(context().workspace))).toMatchObject({ folder: docs, files: [] });
    for (const panel of [0, 1] as const) {
      while (context().workspace.panels[panel].tabs.length < MAX_TABS_PER_PANEL) {
        const id = `${panel}-${context().workspace.panels[panel].tabs.length}`;
        dispatch({ type: "openTab", panel, id, location: docs, defaults: DEFAULT_TAB_DEFAULTS });
      }
    }
    const before = context().workspace;
    const notes: unknown[] = [];
    expect(run({ noteTabMove: (note) => void notes.push(note) })).toMatchObject({ code: "CONFLICT" });
    expect(notes).toMatchObject([{ kind: "full" }]);
    expect(context().workspace).toBe(before);
    expect(calls).toEqual([]);
  });

  it("is off on touch when the page does not support it", () => {
    const { context, dispatch } = setup();
    dispatch({ type: "navigate", location: docs });
    const enabled = [false, true].map((mobile) =>
      pluginCommands([organizer(mobile)])[0]?.isEnabled?.({ ...context(), input: "coarse" }),
    );
    expect(enabled).toEqual([false, true]);
  });
});

describe("plugin commands", () => {
  it("registers the commands of enabled plugins with their own titles", () => {
    const commands = pluginCommands([plugin("checksum"), plugin("off", "disabled")]);
    expect(commands.map((command) => [command.id, command.title])).toEqual([
      ["plugin.checksum.run", "Run checksum"],
      ["plugin.checksum.palette", "Only in the palette"],
    ]);
  });

  it("runs on the selection with the folder shown, and is disabled in the roots overview", async () => {
    const registry = new CommandRegistry<PluginCommandContext>();
    for (const command of pluginCommands([plugin("checksum")])) registry.register(command);
    const { context, dispatch, calls } = setup();
    const id = pluginCommandId("checksum.run");
    expect(registry.isEnabled(id, context())).toBe(false);
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "select", names: ["a.txt", "b.txt"], mode: "replace" });
    await registry.execute(id, context());
    expect(calls).toEqual([
      {
        pluginId: "checksum",
        commandId: "checksum.run",
        request: {
          selection: [
            { rootId: "media", segments: ["docs", "a.txt"] },
            { rootId: "media", segments: ["docs", "b.txt"] },
          ],
          cwd: docs,
          layout: "dual",
        },
      },
    ]);
    const without = setup(false);
    without.dispatch({ type: "navigate", location: docs });
    expect(registry.isEnabled(id, without.context())).toBe(false);
  });

  it("lists commands placed in the context menu after the file menu's and in More", () => {
    const registry = new CommandRegistry<PluginCommandContext>();
    for (const command of pluginCommands([plugin("checksum")])) registry.register(command);
    const ids = pluginMenuCommandIds(registry.all());
    expect(ids).toEqual(["plugin.checksum.run"]);
    const state: MenuState = {
      selectionMode: true,
      selectionCount: 1,
      hasDraft: false,
      actionBar: { order: { browsing: [], selection: [] }, slots: { browsing: 4, selection: 4 } },
      isEnabled: () => true,
      lookOf: (id) => ({ titleKey: id, icon: "command", fromPlugin: true }),
      pluginCommandIds: ids,
    };
    // Without the entries feature modules add (each module tests its own place).
    const moduleIds = new Set(ENABLED_MODULES.menus.map((entry) => entry.commandId));
    const file = (current: MenuState) => menuCommandIds("file", current).filter((id) => !moduleIds.has(id));
    expect(file(state)).toEqual([...FILE_MENU_COMMAND_IDS, "plugin.checksum.run"]);
    expect(menuCommandIds("more", state)).toEqual(["plugin.checksum.run"]);
    expect(menuCommandIds("tab", state)).not.toContain("plugin.checksum.run");
    expect(file({ ...state, isEnabled: (id) => !id.startsWith("plugin.") })).toEqual(FILE_MENU_COMMAND_IDS);
  });

  it("shows a command only where its when clause holds; its key does nothing elsewhere", async () => {
    const zip: PluginDto = {
      ...plugin("zip"),
      commands: [
        {
          id: "zip.unpack",
          title: "Unpack here",
          placements: ["contextMenu"],
          keys: ["Alt+F9"],
          when: "allFiles && targetExtensions in ['.zip'] && folderWritable && !inMount",
        },
        { id: "zip.broken", title: "Broken", placements: ["contextMenu"], keys: [], when: "a &&" },
        { id: "zip.future", title: "Future", placements: ["contextMenu"], keys: [], when: "fancy" },
      ],
    };
    const registry = new CommandRegistry<PluginCommandContext>();
    for (const command of pluginCommands([zip])) registry.register(command);
    const { context, dispatch, calls } = setup();
    dispatch({ type: "navigate", location: docs });
    dispatch({ type: "setCursor", name: "a.txt" });
    const unpack = pluginCommandId("zip.unpack");
    expect(registry.isEnabled(unpack, context())).toBe(false);
    expect(await registry.execute(unpack, context())).toEqual({ status: "disabled", id: unpack });
    expect(calls).toEqual([]);
    const state = (current: PluginCommandContext): MenuState => ({
      selectionMode: false,
      selectionCount: 0,
      hasDraft: false,
      actionBar: { order: { browsing: [], selection: [] }, slots: { browsing: 4, selection: 4 } },
      isEnabled: (id) => registry.isEnabled(id, current),
      lookOf: (id) => ({ titleKey: id, icon: "command", fromPlugin: true }),
      pluginCommandIds: pluginMenuCommandIds(registry.all()),
    });
    // The core's Download is listed only where it runs (not in this registry).
    const core = FILE_MENU_COMMAND_IDS.filter((id) => id !== "entry.download");
    expect(menuCommandIds("file", state(context()))).toEqual(core);
    dispatch({ type: "setCursor", name: "c.zip" });
    expect(registry.isEnabled(unpack, context())).toBe(true);
    expect(menuCommandIds("file", state(context()))).toEqual([...core, unpack]);
    expect(registry.available(context()).map((command) => command.id)).toEqual([unpack]);
  });
});
