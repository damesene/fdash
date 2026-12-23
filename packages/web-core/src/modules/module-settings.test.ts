import { describe, expect, it } from "vitest";
import { DEFAULT_DEVICE_SETTINGS } from "../layout/device-settings.ts";
import { moduleSetting, withModuleSetting } from "./module-settings.ts";

const DECLARED = [
  { moduleId: "pictures", key: "shown", default: true, labelKey: "pictures.shown" },
  { moduleId: "pictures", key: "large", default: false, labelKey: "pictures.large" },
];

describe("module device settings", () => {
  it("are the declared default until the user chose, then the choice", () => {
    expect(moduleSetting(DEFAULT_DEVICE_SETTINGS, "pictures", "shown", DECLARED)).toBe(true);
    expect(moduleSetting(DEFAULT_DEVICE_SETTINGS, "pictures", "large", DECLARED)).toBe(false);
    const changed = withModuleSetting(DEFAULT_DEVICE_SETTINGS, "pictures", "shown", false);
    expect(changed.modules).toEqual({ "pictures.shown": false });
    expect(moduleSetting(changed, "pictures", "shown", DECLARED)).toBe(false);
  });

  it("are off for a setting no enabled module declares", () => {
    expect(moduleSetting(DEFAULT_DEVICE_SETTINGS, "gone", "shown", DECLARED)).toBe(false);
  });
});
