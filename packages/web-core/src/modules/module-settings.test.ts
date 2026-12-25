import { MODULE_SETTINGS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { moduleSetting, moduleSettingName, withModuleSetting } from "./module-settings.ts";
import { ENABLED_MODULES } from "./registry.ts";

describe("settings of modules", () => {
  it("are the value the user's settings have, changed without touching others", () => {
    const settings = { modules: { "pictures.shown": true, "pictures.large": false } };
    expect(moduleSetting(settings, "pictures", "shown")).toBe(true);
    expect(moduleSetting(settings, "pictures", "large")).toBe(false);
    const changed = withModuleSetting(settings, "pictures", "shown", false);
    expect(changed.modules).toEqual({ "pictures.shown": false, "pictures.large": false });
    expect(moduleSetting(changed, "pictures", "shown")).toBe(false);
  });

  it("are the declared default without a value, and off for one nobody declares", () => {
    for (const [name, { default: initial }] of Object.entries(MODULE_SETTINGS)) {
      const [moduleId = "", key = ""] = name.split(".");
      expect(moduleSetting({ modules: {} }, moduleId, key)).toBe(initial);
    }
    expect(moduleSetting({ modules: {} }, "gone", "shown")).toBe(false);
  });

  it("are declared in contracts as on/off choices", () => {
    for (const { moduleId, key } of ENABLED_MODULES.settings) {
      expect(typeof MODULE_SETTINGS[moduleSettingName(moduleId, key)]?.default).toBe("boolean");
    }
  });
});
