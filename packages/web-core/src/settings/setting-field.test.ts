import type { UserSettingsDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_SETTINGS,
  DEVICE_SETTING_FIELDS,
  DEVICE_SETTINGS_SCHEMA_VERSION,
  decodeDeviceSettings,
} from "../layout/device-settings.ts";
import { changedSettings, settingValue, withSettingValue } from "./setting-field.ts";
import { USER_SETTING_FIELDS } from "./user-setting-fields.ts";

const shown: UserSettingsDto = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
};

const field = (key: string) => {
  const found = USER_SETTING_FIELDS.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`no field ${key}`);
  return found;
};

describe("settings fields (B1)", () => {
  it("patches only the fields that differ from what was shown", () => {
    const edited = withSettingValue(
      withSettingValue(shown, field("theme"), "dark"),
      field("showHidden"),
      true,
    );
    expect(changedSettings(USER_SETTING_FIELDS, shown, edited)).toEqual({ theme: "dark", showHidden: true });
    expect(changedSettings(USER_SETTING_FIELDS, shown, shown)).toEqual({});
  });

  it("takes only a choice's own options and only booleans for a toggle", () => {
    expect(withSettingValue(shown, field("theme"), "sepia")).toBe(shown);
    expect(withSettingValue(shown, field("showHidden"), "yes")).toBe(shown);
    expect(settingValue(withSettingValue(shown, field("dateFormat"), "iso"), field("dateFormat"))).toBe(
      "iso",
    );
  });

  it("names each setting once, with distinct option values", () => {
    for (const fields of [USER_SETTING_FIELDS, DEVICE_SETTING_FIELDS]) {
      const keys = fields.map((candidate) => candidate.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const candidate of fields) {
        if (candidate.kind !== "choice") continue;
        const values = candidate.options.map((option) => option.value);
        expect(new Set(values).size).toBe(values.length);
      }
    }
  });

  it("reads back every stored device choice the dialog offers, and its default for an unknown value", () => {
    for (const candidate of DEVICE_SETTING_FIELDS) {
      if (candidate.kind !== "choice") continue;
      for (const option of candidate.options) {
        const stored = { schemaVersion: DEVICE_SETTINGS_SCHEMA_VERSION, [candidate.key]: option.value };
        expect(decodeDeviceSettings(stored)[candidate.key]).toBe(option.value);
      }
      const unknown = { schemaVersion: DEVICE_SETTINGS_SCHEMA_VERSION, [candidate.key]: "unknown" };
      expect(decodeDeviceSettings(unknown)[candidate.key]).toBe(DEFAULT_DEVICE_SETTINGS[candidate.key]);
    }
  });

  it("disables the right button outside the Total Commander mouse mode", () => {
    const rightButton = DEVICE_SETTING_FIELDS.find((candidate) => candidate.key === "rightButton");
    expect(rightButton?.kind === "choice" && rightButton.disabledWhen).toBeTypeOf("function");
    if (rightButton?.kind !== "choice") return;
    expect(rightButton.disabledWhen?.({ ...DEFAULT_DEVICE_SETTINGS, mouseSelection: "standard" })).toBe(true);
    expect(rightButton.disabledWhen?.(DEFAULT_DEVICE_SETTINGS)).toBe(false);
  });
});
