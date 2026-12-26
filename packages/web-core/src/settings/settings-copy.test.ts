import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { decodeSettingsCopy, encodeSettingsCopy } from "./settings-copy.ts";
import type { StoredUserSettings } from "./stored-user-settings.ts";

const stored: StoredUserSettings = {
  revision: 7,
  settings: { ...USER_SETTINGS_DEFAULTS, theme: "dark", homeFolder: { rootId: "media", segments: ["a"] } },
  sets: { phone: { density: "comfortable" } },
};
const text = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe("the copy of the settings", () => {
  it("is read back as it was", () => {
    expect(decodeSettingsCopy(text(encodeSettingsCopy(stored)))).toEqual(stored);
  });

  it("has the default for a value it lacks or this fdash does not know", () => {
    const { layout: _, ...settings } = stored.settings;
    const copy = {
      schemaVersion: 1,
      revision: 7,
      settings: { ...settings, theme: "sepia", modules: {} },
      sets: { phone: { density: "huge", layout: "dual" } },
    };
    expect(decodeSettingsCopy(copy)).toEqual({
      revision: 7,
      settings: { ...stored.settings, theme: "system" },
      sets: { phone: { layout: "dual" } },
    });
  });

  it("is none in another form", () => {
    const copy = encodeSettingsCopy(stored);
    for (const other of [
      undefined,
      "x",
      { ...copy, schemaVersion: 2 },
      { ...copy, settings: null },
      { ...copy, sets: undefined },
    ]) {
      expect(decodeSettingsCopy(other)).toBeUndefined();
    }
  });
});
