import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_SETTINGS,
  type DeviceSettings,
  decodeDeviceSettings,
  encodeDeviceSettings,
  mouseSettings,
} from "./device-settings.ts";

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
      viewerFullWindow: false,
      modules: {},
    });
  });

  it("read back what was stored", () => {
    const settings: DeviceSettings = {
      layout: "single",
      input: "touch",
      newTabStart: "homeRoot",
      density: "comfortable",
      mouseSelection: "standard",
      rightButton: "menu",
      split: 62.5,
      touchDrop: "move",
      lastTouchDrop: "move",
      viewerFullWindow: true,
      modules: { "some-module.someSetting": false },
    };
    const stored = JSON.parse(JSON.stringify(encodeDeviceSettings(settings))) as unknown;
    expect(stored).toEqual({ schemaVersion: 8, ...settings });
    expect(decodeDeviceSettings(stored)).toEqual(settings);
  });

  it("fall back to defaults field by field for missing, unknown or foreign values", () => {
    expect(decodeDeviceSettings(undefined)).toEqual(DEFAULT_DEVICE_SETTINGS);
    expect(decodeDeviceSettings("dual")).toEqual(DEFAULT_DEVICE_SETTINGS);
    expect(decodeDeviceSettings({ layout: "dual" })).toEqual(DEFAULT_DEVICE_SETTINGS);
    expect(decodeDeviceSettings({ schemaVersion: 9, layout: "dual" })).toEqual(DEFAULT_DEVICE_SETTINGS);
    expect(
      decodeDeviceSettings({ schemaVersion: 3, layout: "dual", mouseSelection: "left", split: 140 }),
    ).toEqual({ ...DEFAULT_DEVICE_SETTINGS, layout: "dual" });
    expect(decodeDeviceSettings({ schemaVersion: 2, layout: "dual", density: "huge" })).toEqual({
      ...DEFAULT_DEVICE_SETTINGS,
      layout: "dual",
    });
    // Version 7 had no full window for viewers: they open in their panel.
    expect(decodeDeviceSettings({ schemaVersion: 7, viewerFullWindow: "yes" })).toEqual(
      DEFAULT_DEVICE_SETTINGS,
    );
    expect(decodeDeviceSettings({ schemaVersion: 2, layout: "dual", input: "stylus" })).toEqual({
      ...DEFAULT_DEVICE_SETTINGS,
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
      viewerFullWindow: false,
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
      viewerFullWindow: false,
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
      viewerFullWindow: false,
      modules: {},
    });
    expect(decodeDeviceSettings({ schemaVersion: 4, touchDrop: "always", lastTouchDrop: "link" })).toEqual(
      DEFAULT_DEVICE_SETTINGS,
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
      viewerFullWindow: false,
      modules: {},
    });
    expect(decodeDeviceSettings({ schemaVersion: 5, rightButton: "both" })).toEqual(DEFAULT_DEVICE_SETTINGS);
    // Versions 5 and 6 had no module settings: every module's default applies.
    expect(decodeDeviceSettings({ schemaVersion: 6, layout: "dual", thumbnails: false })).toEqual({
      ...DEFAULT_DEVICE_SETTINGS,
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

  it("give the mouse policy its two settings", () => {
    expect(
      mouseSettings({ ...DEFAULT_DEVICE_SETTINGS, mouseSelection: "standard", rightButton: "menu" }),
    ).toEqual({
      selection: "standard",
      rightButton: "menu",
    });
  });
});
