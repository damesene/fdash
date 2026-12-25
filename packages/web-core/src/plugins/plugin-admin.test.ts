import type { PluginDto, RestartStateDto, StagedPluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  newlyAutoDisabled,
  orderedPlugins,
  pendingChangeText,
  permissionTexts,
  pluginActions,
  restartAttention,
  restartPhase,
  stagedPermissions,
  stagedTitle,
} from "./plugin-admin.ts";

function plugin(overrides: Partial<PluginDto> = {}): PluginDto {
  return {
    id: "movies",
    name: "Movies",
    version: "1.0.0",
    source: "installed",
    status: "enabled",
    permissions: { fs: "none", network: [] },
    commands: [],
    ...overrides,
  };
}

const idle: RestartStateDto = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "a" };

describe("plugin administration (brief 8.8, 11.11)", () => {
  it("labels the change that waits for the restart", () => {
    expect(pendingChangeText(plugin())).toBeNull();
    expect(pendingChangeText(plugin({ pending: { kind: "install", version: "1.0.0" } }))).toEqual({
      key: "plugins.pending.install",
    });
    expect(pendingChangeText(plugin({ pending: { kind: "remove" } }))).toEqual({
      key: "plugins.pending.remove",
    });
    expect(pendingChangeText(plugin({ pending: { kind: "upgrade", version: "2.0.0" } }))).toEqual({
      key: "plugins.pending.upgrade",
      values: { version: "2.0.0" },
    });
  });

  it("says what a plugin may do, or that it asks for nothing", () => {
    expect(permissionTexts({ fs: "none", network: [] })).toEqual([{ key: "plugins.permissions.none" }]);
    expect(permissionTexts({ fs: "read", network: ["api.example.org", "img.example.org"] })).toEqual([
      { key: "plugins.permissions.fsRead" },
      { key: "plugins.permissions.network", values: { hosts: "api.example.org, img.example.org" } },
    ]);
  });

  it("names each permission once, first what an update adds", () => {
    const staged = (network: string[], upgradeFrom?: string): StagedPluginDto => ({
      token: "t".repeat(32),
      plugin: { id: "movies", name: "Movies", version: "2.0.0", permissions: { fs: "read", network } },
      expiresAt: 0,
      ...(upgradeFrom === undefined ? {} : { upgradeFrom }),
    });
    const shown = (package_: StagedPluginDto, installed?: PluginDto) =>
      stagedPermissions(package_, installed).map(({ text, added }) => [
        text.values?.hosts ?? text.key,
        added,
      ]);
    const before = plugin({ permissions: { fs: "none", network: ["a.org", "gone.org"] } });
    expect(shown(staged(["a.org", "b.org"], "1.0.0"), before)).toEqual([
      ["plugins.permissions.fsRead", true],
      ["b.org", true],
      ["a.org", false],
    ]);
    const same = plugin({ permissions: { fs: "read", network: ["a.org"] } });
    const unmarked = [
      ["plugins.permissions.fsRead", false],
      ["a.org", false],
    ];
    expect(shown(staged(["a.org"], "1.0.0"), same)).toEqual(unmarked);
    expect(shown(staged(["a.org"]))).toEqual(unmarked);
  });

  it("lists plugins with an update first, then the user's own, then the built-in ones", () => {
    const listed = [
      plugin({ id: "zip", name: "Zip", source: "builtin" }),
      plugin({ id: "checksum", name: "Checksum", source: "builtin" }),
      plugin({ id: "movies", name: "Movies" }),
      plugin({ id: "alarm", name: "Alarm" }),
    ];
    const ids = (first: readonly string[]) => orderedPlugins(listed, first).map(({ id }) => id);
    expect(ids([])).toEqual(["alarm", "movies", "checksum", "zip"]);
    expect(ids(["movies"])).toEqual(["movies", "alarm", "checksum", "zip"]);
  });

  it("asks to install a new plugin or to update an installed one", () => {
    const staged: StagedPluginDto = {
      token: "t".repeat(32),
      plugin: { id: "movies", name: "Movies", version: "2.0.0", permissions: { fs: "none", network: [] } },
      expiresAt: 0,
    };
    expect(stagedTitle(staged).key).toBe("plugins.install.confirmNew");
    expect(stagedTitle({ ...staged, upgradeFrom: "1.0.0" })).toEqual({
      key: "plugins.install.confirmUpgrade",
      values: { name: "Movies", version: "2.0.0", from: "1.0.0" },
    });
  });

  it("offers the actions that apply: no enabling a staged install, no removing a built-in plugin", () => {
    expect(pluginActions(plugin())).toEqual({
      enable: false,
      disable: true,
      remove: true,
      cancelChange: false,
      settings: false,
    });
    expect(pluginActions(plugin({ status: "autoDisabled" })).enable).toBe(true);
    expect(pluginActions(plugin({ source: "builtin" })).remove).toBe(false);
    expect(pluginActions(plugin({ hasSettings: true })).settings).toBe(true);
    const staged = plugin({
      status: "disabled",
      hasSettings: true,
      pending: { kind: "install", version: "1.0.0" },
    });
    expect(pluginActions(staged)).toEqual({
      enable: false,
      disable: false,
      remove: false,
      cancelChange: true,
      settings: false,
    });
  });

  it("announces only plugins newly disabled after crashes, never on the first list", () => {
    const crashed = plugin({ status: "autoDisabled" });
    expect(newlyAutoDisabled(undefined, [crashed])).toEqual([]);
    expect(newlyAutoDisabled([plugin()], [crashed])).toEqual([crashed]);
    expect(newlyAutoDisabled([crashed], [crashed])).toEqual([]);
  });

  it("asks for attention while changes wait or a restart is scheduled", () => {
    expect(restartAttention(undefined)).toBe(false);
    expect(restartAttention(idle)).toBe(false);
    expect(restartAttention({ ...idle, pendingChanges: true })).toBe(true);
    expect(restartAttention({ ...idle, status: "scheduled", mode: "afterJobs", requestedAt: 1 })).toBe(true);
  });

  it("shows the restart overlay until the core answers with another start", () => {
    const restarting: RestartStateDto = { ...idle, status: "restarting", mode: "now", requestedAt: 1 };
    expect(restartPhase(idle, undefined)).toBe("none");
    expect(restartPhase(restarting, undefined)).toBe("restarting");
    expect(restartPhase(restarting, "a")).toBe("restarting");
    expect(restartPhase({ ...idle, startId: "b" }, "a")).toBe("restarted");
  });
});
