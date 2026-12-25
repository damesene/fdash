import { USER_SETTINGS_DEFAULTS, type UserSettingsDto, type UserSettingsSetDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_DESKTOP_KEYMAP } from "../keymap/keymap.ts";
import {
  effectivePluginValues,
  effectiveValues,
  patchToSend,
  sameSetting,
  settingsTargetOf,
  valuesIn,
  withPatch,
} from "./settings-sets.ts";
import type { StoredUserSettings } from "./stored-user-settings.ts";

function stored(settings: Partial<UserSettingsDto> = {}, phone: UserSettingsSetDto = {}): StoredUserSettings {
  return { revision: 3, settings: { ...USER_SETTINGS_DEFAULTS, ...settings }, sets: { phone } };
}

describe("the values that hold", () => {
  it("are the phone's own on a phone, else those of Everywhere", () => {
    const both = stored({ theme: "dark", density: "compact" }, { density: "comfortable" });
    expect(effectiveValues(both, "phone")).toEqual({ ...both.settings, density: "comfortable" });
    expect(effectiveValues(both, "computer")).toEqual(both.settings);
    expect(valuesIn(both, settingsTargetOf("computer"))).toEqual(both.settings);
  });

  it("differ by entry for shortcuts, viewers and modules, and as a whole for a list", () => {
    const both = stored(
      {
        keymap: { "entry.view": ["F9"], "entry.copy": ["F10"] },
        defaultViewers: { ".log": "a.a", ".txt": "a.a" },
        actionBar: { browsing: ["x", "y"], selection: ["z"] },
        modules: { "a.one": true, "a.two": true },
      },
      {
        keymap: { "entry.view": ["F3", "Alt+V"] },
        defaultViewers: { ".txt": "b.b" },
        actionBar: { browsing: ["y"], selection: [] },
        modules: { "a.two": false },
      },
    );
    expect(effectiveValues(both, "phone")).toMatchObject({
      keymap: { "entry.view": ["F3", "Alt+V"], "entry.copy": ["F10"] },
      defaultViewers: { ".log": "a.a", ".txt": "b.b" },
      actionBar: { browsing: ["y"], selection: [] },
      modules: { "a.one": true, "a.two": false },
    });
  });

  it("are a plugin's in the same way", () => {
    const plugin = { values: { size: 1024, name: "x" }, sets: { phone: { size: 0 } } };
    expect(effectivePluginValues(plugin, "phone")).toEqual({ size: 0, name: "x" });
    expect(effectivePluginValues(plugin, "computer")).toEqual(plugin.values);
  });
});

describe("a change", () => {
  it("is sent for Everywhere as it is", () => {
    const patch = { keymap: { "entry.view": ["F9"] }, theme: null } as const;
    const change = { keymap: { "entry.view": [...patch.keymap["entry.view"]] }, theme: patch.theme };
    expect(patchToSend(stored({ keymap: { "entry.copy": ["F10"] } }), "everywhere", change)).toBe(change);
  });

  it("sends a set only the shortcuts and viewers that differ from Everywhere", () => {
    const both = stored({
      keymap: { "entry.view": ["F9"], "entry.copy": ["F10"] },
      defaultViewers: { ".log": "a.a" },
    });
    const patch = {
      keymap: { "entry.view": ["F9"], "entry.move": ["Alt+M"] },
      defaultViewers: { ".log": "a.a", ".txt": "b.b" },
    };
    // Copy has other keys Everywhere and none here: its default ones.
    expect(patchToSend(both, "phone", patch)).toEqual({
      keymap: { "entry.move": ["Alt+M"], "entry.copy": DEFAULT_DESKTOP_KEYMAP["entry.copy"] },
      defaultViewers: { ".txt": "b.b" },
    });
    expect(effectiveValues(withPatch(both, "phone", patch), "phone")).toMatchObject(patch);
  });

  it("shows Everywhere before the core answers, null being the default", () => {
    const home = { rootId: "media", segments: ["Movies"] };
    const before = stored({ theme: "dark", homeFolder: home, modules: { "thumbnails.shown": false } });
    const after = withPatch(before, "everywhere", {
      theme: null,
      homeFolder: null,
      layout: "dual",
      modules: { "thumbnails.shown": null },
    });
    expect(after).toEqual(stored({ layout: "dual" }));
    expect(after.settings).not.toHaveProperty("homeFolder");
  });

  it("puts a phone's value back with null and keeps none that Everywhere has too", () => {
    const before = stored(
      { theme: "dark", modules: { "thumbnails.shown": true } },
      { density: "comfortable", modules: { "thumbnails.shown": false } },
    );
    expect(
      withPatch(before, "phone", {
        density: null,
        theme: "dark",
        layout: "single",
        modules: { "thumbnails.shown": true },
      }).sets.phone,
    ).toEqual({ layout: "single" });
    expect(withPatch(before, "phone", { layout: "single" }).sets.phone).toEqual({
      ...before.sets.phone,
      layout: "single",
    });
  });

  it("leaves a value of the phone that Everywhere came to have as well", () => {
    const equal = withPatch(stored({}, { theme: "dark" }), "everywhere", { theme: "dark" });
    expect(withPatch(equal, "phone", { layout: "dual" }).sets.phone).toEqual({
      theme: "dark",
      layout: "dual",
    });
  });
});

it("compares values of settings by what they hold", () => {
  expect(sameSetting({ key: "name", dir: "asc" }, { dir: "asc", key: "name" })).toBe(true);
  expect(sameSetting(["a", "b"], ["b", "a"])).toBe(false);
  expect(sameSetting([], {})).toBe(false);
  expect(sameSetting({ a: undefined }, { b: undefined })).toBe(false);
  expect(sameSetting(null, {})).toBe(false);
});
