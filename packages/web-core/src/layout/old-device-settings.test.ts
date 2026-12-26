import { MODULE_SETTINGS, USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { StoredUserSettings } from "../settings/stored-user-settings.ts";
import { USER_SETTING_FIELDS } from "../settings/user-setting-fields.ts";
import {
  DEFAULT_OLD_SETTINGS,
  decodeDeviceSettings,
  type OldDeviceSettings,
  settingsToTakeOver,
} from "./old-device-settings.ts";

describe("settings a browser kept itself", () => {
  it("read back what was stored", () => {
    const settings: OldDeviceSettings = {
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "comfortable",
      mouseSelection: "standard",
      rightButton: "menu",
      split: 62.5,
      touchDrop: "move",
      lastTouchDrop: "move",
      screenSplits: {},
      modules: { "some-module.someSetting": false },
    };
    const stored = JSON.parse(JSON.stringify({ schemaVersion: 9, ...settings })) as unknown;
    expect(decodeDeviceSettings(stored)).toEqual(settings);
  });

  it("fall back to defaults field by field for missing, unknown or foreign values", () => {
    expect(decodeDeviceSettings(undefined)).toEqual(DEFAULT_OLD_SETTINGS);
    expect(decodeDeviceSettings("dual")).toEqual(DEFAULT_OLD_SETTINGS);
    expect(decodeDeviceSettings({ layout: "dual" })).toEqual(DEFAULT_OLD_SETTINGS);
    expect(decodeDeviceSettings({ schemaVersion: 10, layout: "dual" })).toEqual(DEFAULT_OLD_SETTINGS);
    expect(decodeDeviceSettings({ schemaVersion: 11, layout: "dual", split: 20 })).toEqual(
      DEFAULT_OLD_SETTINGS,
    );
    expect(
      decodeDeviceSettings({ schemaVersion: 3, layout: "dual", mouseSelection: "left", split: 140 }),
    ).toEqual({ ...DEFAULT_OLD_SETTINGS, layout: "dual" });
    expect(decodeDeviceSettings({ schemaVersion: 2, layout: "dual", density: "huge" })).toEqual({
      ...DEFAULT_OLD_SETTINGS,
      layout: "dual",
    });
    // Version 8 knew viewers over the whole window.
    expect(decodeDeviceSettings({ schemaVersion: 8, viewerFullWindow: true })).toEqual(DEFAULT_OLD_SETTINGS);
    expect(decodeDeviceSettings({ schemaVersion: 2, layout: "dual", input: "stylus" })).toEqual({
      ...DEFAULT_OLD_SETTINGS,
      layout: "dual",
    });
  });

  it("read version 1 (no density) with the compact density", () => {
    expect(
      decodeDeviceSettings({ schemaVersion: 1, layout: "single", input: "touch", newTabStart: "homeRoot" }),
    ).toEqual({
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "compact",
      mouseSelection: "totalCommander",
      rightButton: "marks",
      split: 50,
      touchDrop: "ask",
      lastTouchDrop: "copy",
      screenSplits: {},
      modules: {},
    });
  });

  it("read version 2 (no mouse selection, no split) with Total Commander and 50 : 50", () => {
    expect(
      decodeDeviceSettings({
        schemaVersion: 2,
        layout: "dual",
        input: "mouse",
        newTabStart: "currentFolder",
        density: "comfortable",
      }),
    ).toEqual({
      layout: "dual",
      input: "mouse",
      newTabStart: "currentFolder",
      density: "comfortable",
      mouseSelection: "totalCommander",
      rightButton: "marks",
      split: 50,
      touchDrop: "ask",
      lastTouchDrop: "copy",
      screenSplits: {},
      modules: {},
    });
  });

  it("read version 3 (no touch drop) with ask and copy", () => {
    const version3 = {
      schemaVersion: 3,
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "compact",
      mouseSelection: "standard",
      split: 40,
    };
    expect(decodeDeviceSettings(version3)).toEqual({
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "compact",
      mouseSelection: "standard",
      rightButton: "marks",
      split: 40,
      touchDrop: "ask",
      lastTouchDrop: "copy",
      screenSplits: {},
      modules: {},
    });
    expect(decodeDeviceSettings({ schemaVersion: 4, touchDrop: "always", lastTouchDrop: "link" })).toEqual(
      DEFAULT_OLD_SETTINGS,
    );
  });

  it("read version 4 (no right button) with marks, the right button it had", () => {
    const version4 = {
      schemaVersion: 4,
      layout: "dual",
      input: "mouse",
      newTabStart: "currentFolder",
      density: "compact",
      mouseSelection: "totalCommander",
      split: 55,
      touchDrop: "move",
      lastTouchDrop: "move",
      screenSplits: {},
      modules: {},
    };
    expect(decodeDeviceSettings(version4)).toEqual({
      layout: "dual",
      input: "mouse",
      newTabStart: "currentFolder",
      density: "compact",
      mouseSelection: "totalCommander",
      rightButton: "marks",
      split: 55,
      touchDrop: "move",
      lastTouchDrop: "move",
      screenSplits: {},
      modules: {},
    });
    expect(decodeDeviceSettings({ schemaVersion: 5, rightButton: "both" })).toEqual(DEFAULT_OLD_SETTINGS);
    // Versions 5 and 6 had no module settings: every module's default applies.
    expect(decodeDeviceSettings({ schemaVersion: 6, layout: "dual", thumbnails: false })).toEqual({
      ...DEFAULT_OLD_SETTINGS,
      layout: "dual",
    });
  });

  it("keep the modules' boolean values under their names, also of modules not known here", () => {
    expect(
      decodeDeviceSettings({
        schemaVersion: 8,
        modules: { "gone.shown": false, "a.b": "yes", nodot: true, "x.y": true },
      }).modules,
    ).toEqual({ "gone.shown": false, "x.y": true });
    expect(decodeDeviceSettings({ schemaVersion: 8, modules: [true] }).modules).toEqual({});
  });

  it("have every choice the settings offer, and the default for an unknown value", () => {
    const old = USER_SETTING_FIELDS.filter(({ key }) => key in DEFAULT_OLD_SETTINGS);
    expect(old).toHaveLength(7);
    for (const candidate of old) {
      const key = candidate.key as "layout";
      if (candidate.kind !== "choice") continue;
      for (const option of candidate.options) {
        const stored = { schemaVersion: 9, [candidate.key]: option.value };
        expect(decodeDeviceSettings(stored)[key]).toBe(option.value);
      }
      const unknown = { schemaVersion: 9, [candidate.key]: "unknown" };
      expect(decodeDeviceSettings(unknown)[key]).toBe(DEFAULT_OLD_SETTINGS[key]);
    }
  });
});

describe("taking them over to the server", () => {
  // Every switch a module declares, turned over; none when no module has any.
  const modules = Object.fromEntries(
    Object.entries(MODULE_SETTINGS).map(([name, setting]) => [name, !setting.default]),
  );
  const ofModules = Object.keys(modules).length === 0 ? {} : { modules };
  const old = {
    schemaVersion: 9,
    ...DEFAULT_OLD_SETTINGS,
    layout: "single",
    density: "comfortable",
    split: 30,
    modules: { ...modules, "gone.shown": true },
  };
  const server = (
    settings: Partial<StoredUserSettings["settings"]> = {},
    phone: StoredUserSettings["sets"]["phone"] = {},
  ): StoredUserSettings => ({
    revision: 1,
    settings: { ...USER_SETTINGS_DEFAULTS, ...settings },
    sets: { phone },
  });

  it("sends what differs from the default, without the state and without modules nobody declares", () => {
    const patch = { layout: "single", density: "comfortable", ...ofModules };
    expect(settingsToTakeOver(old, server(), "everywhere")).toEqual(patch);
    expect(settingsToTakeOver(old, server(), "phone")).toEqual(patch);
  });

  it("leaves what another browser chose first", () => {
    expect(settingsToTakeOver(old, server({ layout: "dual", modules }), "everywhere")).toEqual({
      density: "comfortable",
    });
    // A value for everywhere is none for the phone.
    expect(settingsToTakeOver(old, server({ layout: "dual" }, { density: "compact" }), "phone")).toEqual({
      layout: "single",
      ...ofModules,
    });
  });

  it("has nothing to send from the newer form or from none", () => {
    for (const stored of [undefined, { schemaVersion: 10, split: 30, layout: "single" }]) {
      expect(settingsToTakeOver(stored, server(), "everywhere")).toEqual({});
    }
  });
});
