import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MODULE_SETTINGS, USER_SETTINGS_DEFAULTS } from "./modules/index.ts";
import { UserSettingsPatchSchema, UserSettingsSchema, UserSettingsSetSchema } from "./settings.ts";
import { defineModuleSettings } from "./user-data/index.ts";

describe("the user's settings (ADR-0053)", () => {
  it("have a default for everything but the home folder, those of modules included", () => {
    expect(UserSettingsSchema.parse(USER_SETTINGS_DEFAULTS)).toEqual(USER_SETTINGS_DEFAULTS);
    const { homeFolder: _, ...others } = UserSettingsSchema.shape;
    expect(Object.keys(USER_SETTINGS_DEFAULTS).sort()).toEqual(Object.keys(others).sort());
    expect(Object.keys(USER_SETTINGS_DEFAULTS.modules)).toEqual(Object.keys(MODULE_SETTINGS));
  });

  it("are put back with null, each of them, and no unknown one is taken", () => {
    const fields = Object.keys(UserSettingsSchema.shape).filter((name) => name !== "modules");
    const back = Object.fromEntries(fields.map((name) => [name, null]));
    expect(UserSettingsPatchSchema.parse(back)).toEqual(back);
    const module = { modules: { "thumbnails.shown": null } };
    expect(UserSettingsPatchSchema.parse(module)).toEqual(module);
    expect(UserSettingsPatchSchema.parse({})).toEqual({});
    for (const wrong of [{ colour: "red" }, { theme: "red" }, { modules: { shown: true } }])
      expect(UserSettingsPatchSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
  });

  it("have in a set only what differs", () => {
    const phone = { density: "comfortable", keymap: { "file.copy": ["F5"] } };
    expect(UserSettingsSetSchema.parse(phone)).toEqual(phone);
  });
});

describe("defineModuleSettings", () => {
  it("refuses a default that is no value, and a name that cannot be part of a key", () => {
    const schema = z.enum(["small", "large"]);
    expect(() => defineModuleSettings({ size: { schema, default: "small" } })).not.toThrow();
    expect(() => defineModuleSettings({ "the.size": { schema, default: "small" } })).toThrow("the.size");
    const other = z.boolean() as z.ZodType<string | boolean>;
    expect(() => defineModuleSettings({ size: { schema: other, default: "small" } })).toThrow("size");
  });
});
