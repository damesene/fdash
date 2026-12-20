import { describe, expect, it } from "vitest";
import { CommandRegistry } from "./command-registry.ts";
import { SHELL_COMMANDS, type ShellCommandContext } from "./shell-commands.ts";

function setup(settingsAvailable: boolean) {
  const calls: string[] = [];
  const registry = new CommandRegistry<ShellCommandContext>();
  for (const command of SHELL_COMMANDS) registry.register(command);
  const context: ShellCommandContext = {
    showBookmarks: () => calls.push("bookmarks"),
    openHotlist: () => calls.push("hotlist"),
    settingsAvailable,
    openSettings: () => calls.push("settings"),
  };
  return { calls, registry, context };
}

describe("shell commands", () => {
  it("open the bookmarks, the hotlist and the settings", async () => {
    const { calls, registry, context } = setup(true);
    await registry.execute("bookmarks.show", context);
    await registry.execute("bookmarks.hotlist", context);
    await registry.execute("settings.open", context);
    expect(calls).toEqual(["bookmarks", "hotlist", "settings"]);
  });

  it("cannot open the settings while they did not load", async () => {
    const { calls, registry, context } = setup(false);
    expect(registry.isEnabled("settings.open", context)).toBe(false);
    expect(await registry.execute("settings.open", context)).toEqual({
      status: "disabled",
      id: "settings.open",
    });
    expect(calls).toEqual([]);
  });
});
