import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_SETTINGS,
  deviceSettingsOf,
  deviceSettingsPatch,
  mouseSettings,
} from "./device-settings.ts";
import { DEFAULT_DEVICE_STATE } from "./device-state.ts";

describe("device settings", () => {
  it("start in the current folder with automatic layout and input", () => {
    expect(DEFAULT_DEVICE_SETTINGS).toEqual({
      layout: "auto",
      input: "auto",
      newTabStart: "currentFolder",
      density: "compact",
      mouseSelection: "totalCommander",
      rightButton: "marks",
      split: 50,
      touchDrop: "ask",
      lastTouchDrop: "copy",
      modules: {},
    });
  });

  it("are the user's settings with the state of the device", () => {
    const shown = deviceSettingsOf(
      { ...USER_SETTINGS_DEFAULTS, layout: "dual", theme: "dark" },
      { split: 60, lastTouchDrop: "move" },
    );
    expect(shown).toEqual({
      ...DEFAULT_DEVICE_SETTINGS,
      layout: "dual",
      split: 60,
      lastTouchDrop: "move",
      modules: USER_SETTINGS_DEFAULTS.modules,
    });
    expect(deviceSettingsOf(USER_SETTINGS_DEFAULTS, DEFAULT_DEVICE_STATE)).toEqual({
      ...DEFAULT_DEVICE_SETTINGS,
      modules: USER_SETTINGS_DEFAULTS.modules,
    });
  });

  it("send only the user's settings that changed, never the state of the device", () => {
    const shown = { ...DEFAULT_DEVICE_SETTINGS, modules: { "a.shown": true, "b.shown": true } };
    expect(deviceSettingsPatch(shown, { ...shown, split: 20, lastTouchDrop: "move" })).toEqual({});
    expect(
      deviceSettingsPatch(shown, {
        ...shown,
        density: "comfortable",
        modules: { "a.shown": false, "b.shown": true },
      }),
    ).toEqual({ density: "comfortable", modules: { "a.shown": false } });
  });

  it("give the mouse policy its two settings", () => {
    expect(
      mouseSettings({ ...DEFAULT_DEVICE_SETTINGS, mouseSelection: "standard", rightButton: "menu" }),
    ).toEqual({
      selection: "standard",
      rightButton: "menu",
    });
  });
});
