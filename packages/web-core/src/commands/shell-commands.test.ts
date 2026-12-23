import { describe, expect, it } from "vitest";
import type { Layout } from "../layout/layout-policy.ts";
import { CommandRegistry } from "./command-registry.ts";
import { SHELL_COMMANDS, type ShellCommandContext } from "./shell-commands.ts";

function setup(settingsAvailable: boolean, layout?: Layout) {
  const calls: string[] = [];
  const registry = new CommandRegistry<ShellCommandContext>();
  for (const command of SHELL_COMMANDS) registry.register(command);
  const context: ShellCommandContext = {
    ...(layout === undefined ? {} : { layout }),
    showPlaces: () => calls.push("places"),
    showSurface: (surface) => calls.push(`${surface} drawer`),
    settingsAvailable,
    openSettings: () => calls.push("settings"),
    openAbout: () => calls.push("about"),
  };
  return { calls, registry, context };
}

describe("shell commands", () => {
  it("open the places view and the settings", async () => {
    const { calls, registry, context } = setup(true);
    await registry.execute("places.show", context);
    await registry.execute("settings.open", context);
    await registry.execute("app.about", context);
    expect(calls).toEqual(["places", "settings", "about"]);
  });

  it("open the places dialog on the dual layout and the places drawer on the single one", async () => {
    const dual = setup(true, "dual");
    await dual.registry.execute("places.show", dual.context);
    expect(dual.calls).toEqual(["places"]);
    const single = setup(true, "single");
    await single.registry.execute("places.show", single.context);
    expect(single.calls).toEqual(["places drawer"]);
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

  it("mark Settings while plugin changes wait for a restart (brief 11.11)", () => {
    const { registry, context } = setup(true);
    const settings = registry.get("settings.open");
    expect(settings?.attention?.(context)).toBeUndefined();
    expect(settings?.attention?.({ ...context, restartPending: true })).toBe(
      "commands.settings.restartPending",
    );
  });

  it("cancel a scheduled restart only while one is scheduled", async () => {
    const { calls, registry, context } = setup(true);
    expect(registry.isEnabled("restart.cancel", context)).toBe(false);
    const scheduled = {
      ...context,
      restartScheduled: true,
      cancelRestart: () => calls.push("cancel restart"),
    };
    await registry.execute("restart.cancel", scheduled);
    expect(calls).toEqual(["cancel restart"]);
  });
});
