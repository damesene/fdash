import { describe, expect, it } from "vitest";
import { withModuleEntries } from "../commands/action-bar-order.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "../keymap/keymap.ts";
import type { CoreModule } from "./core-module.ts";
import { composeModules, ENABLED_MODULES, isModuleEnabled, MODULE_REGISTRY } from "./registry.ts";

const PROBE: CoreModule = {
  id: "probe",
  keymap: { "probe.run": ["Alt+Q"] },
  actionBar: [
    { mode: "selection", commandId: "probe.run", after: "entry.delete" },
    { mode: "browsing", commandId: "probe.last", after: "not.there" },
  ],
};

describe("the module registry", () => {
  it("switches on exactly the modules flagged on, by their ids", () => {
    const flagged = Object.entries(MODULE_REGISTRY).filter(([, entry]) => entry.enabled);
    expect(ENABLED_MODULES.ids).toEqual(flagged.map(([, entry]) => entry.module.id));
    for (const [name, entry] of Object.entries(MODULE_REGISTRY)) {
      // A module is registered under its id, the name of its folder.
      expect(entry.module.id).toBe(name);
      expect(isModuleEnabled(name)).toBe(entry.enabled);
    }
    expect(isModuleEnabled("unknown")).toBe(false);
  });

  it("contributes the keys and action bar entries of enabled modules only", () => {
    const on = composeModules({ probe: { module: PROBE, enabled: true } });
    expect(on).toEqual({
      ids: ["probe"],
      keymap: { "probe.run": ["Alt+Q"] },
      actionBar: PROBE.actionBar,
      menus: [],
      jobActions: [],
      pluginCommandGroups: [],
      drawerSwipes: [],
      deviceSettings: [],
      webManifest: {},
    });
    const off = composeModules({
      probe: { module: PROBE, enabled: false },
      ...Object.fromEntries(
        Object.entries(MODULE_REGISTRY).map(([name, entry]) => [name, { ...entry, enabled: false }]),
      ),
    });
    expect(off).toEqual({
      ids: [],
      keymap: {},
      actionBar: [],
      menus: [],
      jobActions: [],
      pluginCommandGroups: [],
      drawerSwipes: [],
      deviceSettings: [],
      webManifest: {},
    });
    expect(DEFAULT_DESKTOP_KEYMAP["probe.run"]).toBeUndefined();
  });

  it("lists the device settings of enabled modules with their module's id", () => {
    const setting = { key: "shown", default: true, labelKey: "a.shown" };
    const composed = composeModules({
      a: { module: { id: "a", deviceSettings: [setting] }, enabled: true },
      b: { module: { id: "b", deviceSettings: [setting] }, enabled: false },
    });
    expect(composed.deviceSettings).toEqual([{ ...setting, moduleId: "a" }]);
  });

  it("merges the manifest members of enabled modules, a later module's member winning", () => {
    const module = (id: string, webManifest: Readonly<Record<string, unknown>>): CoreModule => ({
      id,
      webManifest,
    });
    const composed = composeModules({
      a: { module: module("a", { share_target: { action: "/a" }, note: 1 }), enabled: true },
      b: { module: module("b", { note: 2 }), enabled: true },
      c: { module: module("c", { off: true }), enabled: false },
    });
    expect(composed.webManifest).toEqual({ share_target: { action: "/a" }, note: 2 });
  });

  it("places action bar entries after the item they name, or last", () => {
    const order = { browsing: ["a", "b"], selection: ["entry.delete", "c"] };
    expect(withModuleEntries(order, PROBE.actionBar ?? [])).toEqual({
      browsing: ["a", "b", "probe.last"],
      selection: ["entry.delete", "probe.run", "c"],
    });
    expect(withModuleEntries(order, [])).toEqual(order);
  });
});
