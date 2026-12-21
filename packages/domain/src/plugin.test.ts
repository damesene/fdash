import { describe, expect, it } from "vitest";
import {
  autoDisablePlugin,
  disablePlugin,
  enablePlugin,
  failPlugin,
  isPluginActive,
  PLUGIN_STATUSES,
  type Plugin,
  type PluginId,
  type PluginStatus,
  parsePluginId,
} from "./plugin.ts";

const plugin = (status: PluginStatus, reason?: string): Plugin => ({
  id: "acme-zip" as PluginId,
  version: "1.0.0",
  source: "installed",
  status,
  ...(reason === undefined ? {} : { reason }),
});

describe("plugin ids", () => {
  it("accepts manifest ids and refuses everything usable as a path or a prefix separator", () => {
    expect(parsePluginId("movie-organizer").ok).toBe(true);
    expect(parsePluginId("7zip").ok).toBe(true);
    for (const bad of ["", "-zip", "Zip", "acme.zip", "a/b", "a:b", "x".repeat(65)]) {
      expect(parsePluginId(bad).ok, bad).toBe(false);
    }
  });
});

describe("plugin status", () => {
  it("only an enabled plugin may run", () => {
    expect(PLUGIN_STATUSES.filter((status) => isPluginActive(plugin(status)))).toEqual(["enabled"]);
  });

  it("enables a disabled or auto-disabled plugin and forgets the reason", () => {
    for (const status of ["enabled", "disabled", "autoDisabled"] as const) {
      const enabled = enablePlugin(plugin(status, "why"));
      expect(enabled).toEqual({ ok: true, value: plugin("enabled") });
    }
  });

  it("refuses to enable a failed plugin and names its reason", () => {
    const refused = enablePlugin(plugin("failed", "requires SDK ^0.2.0"));
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe("CONFLICT");
    expect(refused.error.message).toContain("requires SDK ^0.2.0");
  });

  it("disables enabled and auto-disabled plugins, and keeps failed ones as they are", () => {
    expect(disablePlugin(plugin("enabled"))).toEqual(plugin("disabled", "Disabled by the owner"));
    expect(disablePlugin(plugin("autoDisabled", "crashed")).status).toBe("disabled");
    expect(disablePlugin(plugin("failed", "bad"))).toEqual(plugin("failed", "bad"));
    expect(disablePlugin(plugin("disabled", "earlier"))).toEqual(plugin("disabled", "earlier"));
  });

  it("auto-disables only an enabled plugin", () => {
    expect(autoDisablePlugin(plugin("enabled"), "3 crashes")).toEqual(plugin("autoDisabled", "3 crashes"));
    expect(autoDisablePlugin(plugin("disabled", "owner"), "3 crashes")).toEqual(plugin("disabled", "owner"));
  });

  it("marks any plugin failed with the reason", () => {
    for (const status of PLUGIN_STATUSES) {
      expect(failPlugin(plugin(status), "missing capability")).toEqual(
        plugin("failed", "missing capability"),
      );
    }
  });
});
