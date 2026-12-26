import type { PluginDto } from "@fdash-app/contracts";
import {
  BROWSE_COMMANDS,
  CommandRegistry,
  createWorkspace,
  DEFAULT_ACTION_BAR_ORDER,
  pluginCommands,
  workspaceReducer,
} from "@fdash-app/web-core";
import { fakeBrowseContext } from "@fdash-app/web-core/testing";
import { describe, expect, it } from "vitest";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { createI18n } from "../i18n/i18n.ts";
import { actionBarButtons } from "./action-bar-buttons.ts";
import type { AppContext } from "./app-shell-parts.ts";

const { t } = createI18n();

const PLUGIN: PluginDto = {
  id: "zip",
  name: "Zip",
  version: "1.0.0",
  source: "builtin",
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [{ id: "zip.pack", title: "Pack into zip", placements: ["contextMenu"], keys: [] }],
};

/** The More button of a bar with `slots` buttons. */
function moreButton(slots: number, plugins: readonly PluginDto[]) {
  const registry = new CommandRegistry<AppContext>();
  for (const command of [...BROWSE_COMMANDS, ...pluginCommands(plugins)]) registry.register(command);
  const workspace = workspaceReducer(createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }), {
    type: "navigate",
    location: { rootId: "media", segments: [] },
  });
  const context = {
    ...fakeBrowseContext({ workspace }),
    isWritable: () => true,
    requestAction: () => undefined,
    invokePluginCommand: () => undefined,
  } as unknown as AppContext;
  const actionBar: ActionBarState = {
    order: DEFAULT_ACTION_BAR_ORDER,
    slots: { browsing: slots, selection: slots },
    report: () => undefined,
  };
  return actionBarButtons(t, registry, context, false, actionBar).find(({ id }) => id === "menu:more");
}

describe("the More button of the action bar", () => {
  it("opens the menu for a plugin's command when the bar has room for all of fdash's own", () => {
    expect(moreButton(100, [PLUGIN])?.enabled).toBe(true);
  });

  it("is off when its menu would be empty, and on for commands the bar has no room for", () => {
    expect(moreButton(100, [])?.enabled).toBe(false);
    expect(moreButton(2, [])?.enabled).toBe(true);
  });
});
