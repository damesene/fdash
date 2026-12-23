import { describe, expect, it } from "vitest";
import { windowControlsColors } from "./window-controls.ts";

describe("the window controls payload from the page", () => {
  it("takes exactly two #rrggbb colours", () => {
    expect(windowControlsColors({ color: "#d9dee5", symbolColor: "#1C2128" })).toEqual({
      color: "#d9dee5",
      symbolColor: "#1C2128",
    });
  });

  it("refuses anything else: other colour syntax, missing or extra fields, other values", () => {
    for (const value of [
      { color: "red", symbolColor: "#000000" },
      { color: "#fff", symbolColor: "#000000" },
      { color: "#000000" },
      { color: "#000000", symbolColor: "#000000", height: 99 },
      "#000000",
      null,
      undefined,
    ]) {
      expect(windowControlsColors(value)).toBeUndefined();
    }
  });
});
