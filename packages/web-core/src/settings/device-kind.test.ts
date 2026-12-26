import { describe, expect, it } from "vitest";
import { deviceKind, settingsSetOf } from "./device-kind.ts";

describe("deviceKind", () => {
  it.each([
    ["a phone upright", true, 390, 844, "phone"],
    ["a phone on its side", true, 844, 390, "phone"],
    ["a tablet", true, 744, 1133, "computer"],
    ["a screen of exactly 600 px", true, 600, 960, "computer"],
    ["a foldable, folded", true, 412, 915, "phone"],
    ["a foldable, unfolded", true, 720, 812, "computer"],
    ["a small screen without touch", false, 480, 320, "computer"],
    ["a notebook with a touch screen", false, 1536, 864, "computer"],
    ["one of 1920 x 1080 shown at 200 %, which is as small as a phone", false, 960, 540, "computer"],
  ])("%s", (_name, touch, width, height, kind) => {
    expect(deviceKind({ touch, width, height })).toBe(kind);
  });

  it("has a set of settings on a phone only", () => {
    expect(settingsSetOf("phone")).toBe("phone");
    expect(settingsSetOf("computer")).toBeUndefined();
  });
});
