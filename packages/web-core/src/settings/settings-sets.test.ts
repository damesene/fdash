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
  withChange,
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
  const both = stored(
    { keymap: { "entry.view": ["F9"], "entry.copy": ["F10"] }, defaultViewers: { ".log": "a.a" } },
    { keymap: { "entry.move": ["Alt+M"] }, defaultViewers: { ".txt": "b.b" } },
  );

  it("sends the maps of shortcuts and viewers whole, with only its own entries changed", () => {
    const change = {
      theme: null,
      keymap: { "entry.view": ["F3", "Alt+V"], "entry.copy": null },
      defaultViewers: { ".md": "c.c" },
    };
    expect(patchToSend(both, "everywhere", change)).toEqual({
      theme: null,
      keymap: { "entry.view": ["F3", "Alt+V"] },
      defaultViewers: { ".log": "a.a", ".md": "c.c" },
    });
    expect(patchToSend(both, "phone", change)).toEqual({
      theme: null,
      keymap: { "entry.move": ["Alt+M"], "entry.view": ["F3", "Alt+V"] },
      defaultViewers: { ".txt": "b.b", ".md": "c.c" },
    });
    expect(patchToSend(both, "phone", { layout: "dual" })).toEqual({ layout: "dual" });
  });

  it("puts all of them back with null alone", () => {
    const change = { keymap: null, defaultViewers: null };
    for (const target of ["everywhere", "phone"] as const) {
      expect(patchToSend(both, target, change)).toEqual(change);
    }
    expect(withChange(both, "phone", change).sets.phone).toEqual({});
  });

  it("gives a set no entry that Everywhere has as well, be it by default", () => {
    const copy = [...(DEFAULT_DESKTOP_KEYMAP["entry.copy"] ?? [])];
    const change = {
      // View has the keys of Everywhere, rename fdash's own; copy has other keys Everywhere.
      keymap: {
        "entry.view": ["F9"],
        "entry.rename": [...(DEFAULT_DESKTOP_KEYMAP["entry.rename"] ?? [])],
        "entry.copy": copy,
      },
      defaultViewers: { ".log": "a.a" },
    };
    expect(patchToSend(both, "phone", change)).toEqual({
      keymap: { "entry.move": ["Alt+M"], "entry.copy": copy },
      defaultViewers: { ".txt": "b.b" },
    });
    expect(valuesIn(withChange(both, "phone", change), "phone").keymap).toEqual({
      "entry.view": ["F9"],
      "entry.move": ["Alt+M"],
    });
  });

  it("may depend on what the core has when it is sent", () => {
    const next = ({ revision }: StoredUserSettings) => ({ keymap: { "entry.view": [`F${revision}`] } });
    expect(patchToSend(stored(), "everywhere", next)).toEqual({ keymap: { "entry.view": ["F3"] } });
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
