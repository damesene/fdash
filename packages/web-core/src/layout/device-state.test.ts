import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_STATE,
  type DeviceState,
  decodeDeviceState,
  encodeDeviceState,
  hasOldSettings,
} from "./device-state.ts";

describe("the state of a device's windows", () => {
  it("reads back what was stored", () => {
    const state: DeviceState = { split: 62.5, lastTouchDrop: "move" };
    const stored = JSON.parse(JSON.stringify(encodeDeviceState(state))) as unknown;
    expect(stored).toEqual({ schemaVersion: 10, ...state });
    expect(decodeDeviceState(stored)).toEqual(state);
  });

  it("falls back to its defaults field by field, and altogether for a version it does not know", () => {
    expect(decodeDeviceState({ schemaVersion: 10, split: 140, lastTouchDrop: "move" })).toEqual({
      split: 50,
      lastTouchDrop: "move",
    });
    expect(decodeDeviceState({ schemaVersion: 10, split: 40, lastTouchDrop: "link" })).toEqual({
      split: 40,
      lastTouchDrop: "copy",
    });
    for (const stored of [undefined, null, "x", { split: 40 }, { schemaVersion: 11, split: 40 }]) {
      expect(decodeDeviceState(stored)).toEqual(DEFAULT_DEVICE_STATE);
    }
  });

  it("keeps settings of an older form that wait to be taken over", () => {
    const old = { schemaVersion: 9, layout: "dual", split: 50, lastTouchDrop: "copy" };
    expect(hasOldSettings(old)).toBe(true);
    const next = encodeDeviceState({ split: 30, lastTouchDrop: "move" }, old);
    expect(next).toEqual({ ...old, split: 30, lastTouchDrop: "move" });
    expect(decodeDeviceState(next).split).toBe(30);
    const state = encodeDeviceState(decodeDeviceState(next));
    expect(hasOldSettings(state)).toBe(false);
    expect(encodeDeviceState({ split: 20, lastTouchDrop: "copy" }, state)).not.toHaveProperty("layout");
  });
});
