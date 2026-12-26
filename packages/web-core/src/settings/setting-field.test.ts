import { USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { settingValue, withSettingValue } from "./setting-field.ts";
import { USER_SETTING_FIELDS } from "./user-setting-fields.ts";

const shown: UserSettingsDto = USER_SETTINGS_DEFAULTS;

const field = (key: string) => {
  const found = USER_SETTING_FIELDS.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`no field ${key}`);
  return found;
};

describe("settings fields (B1)", () => {
  it("takes only a choice's own options and only booleans for a toggle", () => {
    expect(withSettingValue(shown, field("theme"), "sepia")).toBe(shown);
    expect(withSettingValue(shown, field("showHidden"), "yes")).toBe(shown);
    expect(settingValue(withSettingValue(shown, field("dateFormat"), "iso"), field("dateFormat"))).toBe(
      "iso",
    );
  });

  it("names each setting once, with distinct option values", () => {
    const keys = USER_SETTING_FIELDS.map((candidate) => candidate.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const candidate of USER_SETTING_FIELDS) {
      if (candidate.kind !== "choice") continue;
      const values = candidate.options.map((option) => option.value);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  it("disables the right button outside the Total Commander mouse mode", () => {
    const rightButton = USER_SETTING_FIELDS.find((candidate) => candidate.key === "rightButton");
    expect(rightButton?.kind === "choice" && rightButton.disabledWhen).toBeTypeOf("function");
    if (rightButton?.kind !== "choice") return;
    expect(rightButton.disabledWhen?.({ ...shown, mouseSelection: "standard" })).toBe(true);
    expect(rightButton.disabledWhen?.(shown)).toBe(false);
  });
});
