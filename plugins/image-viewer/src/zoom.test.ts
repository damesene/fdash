import { fitScale } from "@fdash-app/plugin-sdk/web";
import { describe, expect, it } from "vitest";
import { FIT, percent, pinchZoom, savedZoom, scaleOf, stepZoom } from "./zoom.ts";

describe("zoom", () => {
  it("fits a large image into the stage and never enlarges a small one", () => {
    expect(fitScale({ width: 1600, height: 400 }, { width: 800, height: 600 })).toBe(0.5);
    expect(fitScale({ width: 400, height: 1200 }, { width: 800, height: 600 })).toBe(0.5);
    expect(fitScale({ width: 320, height: 200 }, { width: 800, height: 600 })).toBe(1);
    expect(fitScale({ width: 0, height: 0 }, { width: 800, height: 600 })).toBe(1);
    expect(scaleOf(FIT, { width: 1600, height: 400 }, { width: 800, height: 600 })).toBe(0.5);
  });

  it("steps through the zoom levels from the scale shown, also from a fitted one between them", () => {
    expect(stepZoom(1, "in")).toEqual({ kind: "scale", scale: 1.5 });
    expect(stepZoom(1, "out")).toEqual({ kind: "scale", scale: 2 / 3 });
    expect(stepZoom(0.42, "in")).toEqual({ kind: "scale", scale: 0.5 });
    expect(stepZoom(0.42, "out")).toEqual({ kind: "scale", scale: 1 / 3 });
    expect(stepZoom(16, "in")).toEqual({ kind: "scale", scale: 16 });
    expect(stepZoom(0.05, "out")).toEqual({ kind: "scale", scale: 0.05 });
  });

  it("keeps a pinch within the range and reads scales as percent", () => {
    expect(pinchZoom(1, 2.5)).toEqual({ kind: "scale", scale: 2.5 });
    expect(pinchZoom(8, 4)).toEqual({ kind: "scale", scale: 16 });
    expect(pinchZoom(0.1, 0.1)).toEqual({ kind: "scale", scale: 0.05 });
    expect(percent(0.5)).toBe("50 %");
    expect(percent(2 / 3)).toBe("67 %");
  });

  it("reads a saved zoom back, and fits the image for anything else", () => {
    expect(savedZoom({ zoom: 2 })).toEqual({ kind: "scale", scale: 2 });
    for (const state of [undefined, null, 2, [], { zoom: "2" }, { zoom: 900 }]) {
      expect(savedZoom(state)).toBe(FIT);
    }
  });
});
