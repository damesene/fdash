import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_STATE,
  type DeviceState,
  decodeDeviceState,
  encodeDeviceState,
  hasOldSettings,
  withScreenSplit,
} from "./device-state.ts";

describe("the state of a device's windows", () => {
  it("reads back what was stored", () => {
    const state: DeviceState = {
      split: 62.5,
      lastTouchDrop: "move",
      screenSplits: { "shelf/main": 40 },
    };
    const stored = JSON.parse(JSON.stringify(encodeDeviceState(state))) as unknown;
    expect(stored).toEqual({ schemaVersion: 10, ...state });
    expect(decodeDeviceState(stored)).toEqual(state);
  });

  it("falls back to its defaults field by field, and altogether for a version it does not know", () => {
    expect(decodeDeviceState({ schemaVersion: 10, split: 140, lastTouchDrop: "move" })).toEqual({
      split: 50,
      lastTouchDrop: "move",
      screenSplits: {},
    });
    expect(decodeDeviceState({ schemaVersion: 10, split: 40, lastTouchDrop: "link" })).toEqual({
      split: 40,
      lastTouchDrop: "copy",
      screenSplits: {},
    });
    const odd = { schemaVersion: 10, screenSplits: { a: 30, b: "wide", c: 400 } };
    expect(decodeDeviceState(odd).screenSplits).toEqual({ a: 30 });
    for (const stored of [undefined, null, "x", { split: 40 }, { schemaVersion: 11, split: 40 }]) {
      expect(decodeDeviceState(stored)).toEqual(DEFAULT_DEVICE_STATE);
    }
  });

  it("keeps settings of an older form that wait to be taken over", () => {
    const old = { schemaVersion: 9, layout: "dual", split: 50, lastTouchDrop: "copy" };
    expect(hasOldSettings(old)).toBe(true);
    const next = encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 30, lastTouchDrop: "move" }, old);
    expect(next).toEqual({ ...old, split: 30, lastTouchDrop: "move", screenSplits: {} });
    expect(decodeDeviceState(next).split).toBe(30);
    const state = encodeDeviceState(decodeDeviceState(next));
    expect(hasOldSettings(state)).toBe(false);
    expect(encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 20 }, state)).not.toHaveProperty("layout");
  });

  it("remembers the border of each described screen until it is put back", () => {
    const moved = withScreenSplit(withScreenSplit(DEFAULT_DEVICE_STATE, "a", 40), "b", 60);
    expect(moved.screenSplits).toEqual({ a: 40, b: 60 });
    expect(withScreenSplit(moved, "a", undefined).screenSplits).toEqual({ b: 60 });
  });
});
