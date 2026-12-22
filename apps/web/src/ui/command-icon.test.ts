import type { PluginDto } from "@fdash-app/contracts";
import { ICON_NAMES } from "@fdash-app/ui-kit";
import {
  BROWSE_COMMANDS,
  COMMAND_ICONS,
  CommandRegistry,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  GENERIC_COMMAND_ICON,
  type PluginCommandContext,
  pluginCommands,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { commandView, iconOf } from "./command-icon.ts";

const { t } = createI18n();

describe("command icons", () => {
  it("ui-kit knows every icon a web-core command can name", () => {
    const known = new Set<string>(ICON_NAMES);
    expect(COMMAND_ICONS.filter((name) => !known.has(name))).toEqual([]);
  });

  it("draws a command's own icon, the generic one for a command without one", () => {
    expect(iconOf({ icon: "paste" })).toBe("paste");
    expect(iconOf({})).toBe(GENERIC_COMMAND_ICON);
    expect(iconOf(undefined)).toBe(GENERIC_COMMAND_ICON);
  });

  it("gives a plugin command its own SVG and the plugin badge", () => {
    expect(iconOf({ iconSvg: "<svg/>", fromPlugin: true })).toEqual({
      name: GENERIC_COMMAND_ICON,
      svg: "<svg/>",
      plugin: true,
    });
    expect(iconOf({ fromPlugin: true })).toEqual({ name: GENERIC_COMMAND_ICON, plugin: true });
  });
});

describe("commandView", () => {
  function setup() {
    let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
    const registry = new CommandRegistry<PluginCommandContext>();
    for (const command of BROWSE_COMMANDS) registry.register(command);
    const context = (): PluginCommandContext => ({
      workspace,
      dispatch: (action) => {
        workspace = workspaceReducer(workspace, action);
      },
      newTabId: () => "t",
      tabDefaults: DEFAULT_TAB_DEFAULTS,
      rowsOf: () => [],
      pageSize: 10,
      mountFile: async () => false,
      downloadFile: () => undefined,
      refresh: async () => true,
      editPath: () => undefined,
      showInfo: () => undefined,
      isWritable: () => true,
      requestAction: () => undefined,
    });
    return { registry, context };
  }

  it("flips the hidden-files toggle's title and icon with the tab's state", async () => {
    const { registry, context } = setup();
    expect(commandView(t, registry, "view.toggleHidden", context())).toEqual({
      label: "Show hidden files",
      icon: "showHidden",
    });
    await registry.execute("view.toggleHidden", context());
    expect(commandView(t, registry, "view.toggleHidden", context())).toEqual({
      label: "Hide hidden files",
      icon: "hideHidden",
    });
    // Without the state (lists of every command) the command's own title.
    expect(commandView(t, registry, "view.toggleHidden").label).toBe("Show hidden files");
  });

  it("names a plugin command by its own title with its icon and badge", () => {
    const { registry, context } = setup();
    const plugin: PluginDto = {
      id: "zip",
      name: "Zip",
      version: "1.0.0",
      source: "builtin",
      status: "enabled",
      permissions: { fs: "read", network: [] },
      commands: [
        {
          id: "zip.pack",
          title: "Pack into zip",
          placements: ["contextMenu"],
          keys: [],
          iconSvg: "<svg/>",
          variants: [{ when: "showHidden", title: "Pack, hidden files too" }],
        },
      ],
    };
    for (const command of pluginCommands([plugin])) registry.register(command);
    expect(commandView(t, registry, "plugin.zip.pack", context())).toEqual({
      label: "Pack into zip",
      icon: { name: GENERIC_COMMAND_ICON, svg: "<svg/>", plugin: true },
    });
    context().dispatch({ type: "setShowHidden", showHidden: true });
    expect(commandView(t, registry, "plugin.zip.pack", context()).label).toBe("Pack, hidden files too");
  });
});
