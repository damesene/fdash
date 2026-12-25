import { describe, expect, it } from "vitest";
import { DEFAULT_ACTION_BAR_ORDER } from "../../commands/action-bar-order.ts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../../keymap/keymap.ts";
import { composeModules, isModuleEnabled, MODULE_REGISTRY } from "../registry.ts";
import { FILTER_MODULE } from "./filter-module.ts";

describe("the type-to-filter module", () => {
  it("is registered and switched on (owner decision 2026-12-21)", () => {
    expect(MODULE_REGISTRY.filter).toEqual({ module: FILTER_MODULE, enabled: true });
    expect(isModuleEnabled("filter")).toBe(true);
  });

  it("closes with Escape by default, a key no other command has", () => {
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP);
    expect(keymap.commandFor("Escape")).toBe("filter.close");
    expect(keymap.conflicts).toEqual([]);
  });

  it("puts Filter after Sort in the phone's browsing list, and nothing while switched off", () => {
    const browsing = DEFAULT_ACTION_BAR_ORDER.browsing;
    expect(browsing[browsing.indexOf("view.sortMenu") + 1]).toBe("filter.open");
    expect(DEFAULT_ACTION_BAR_ORDER.selection).not.toContain("filter.open");
    expect(composeModules({ filter: { module: FILTER_MODULE, enabled: false } })).toEqual({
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
  });
});
