import { describe, expect, it } from "vitest";
import { physicalCode } from "./physical-key.ts";

describe("the physical key of a press", () => {
  it("is its code whenever it has one, whatever the layout types", () => {
    expect(physicalCode({ code: "KeyZ", key: "y" })).toBe("KeyZ");
    expect(physicalCode({ code: "NumpadEnter", key: "Enter" })).toBe("NumpadEnter");
    expect(physicalCode({ code: "ShiftLeft", key: "Shift" })).toBe("ShiftLeft");
  });

  it("comes from the key of a press without a code", () => {
    const of = (key: string) => physicalCode({ code: "", key });
    const named = [
      "Enter",
      "Escape",
      "Tab",
      "Delete",
      "PageUp",
      "ArrowLeft",
      "ContextMenu",
      "F1",
      "F19",
      "F24",
    ];
    for (const key of named) expect(of(key)).toBe(key);
    expect(of(" ")).toBe("Space");
    expect(of("a")).toBe("KeyA");
    expect(of("A")).toBe("KeyA");
    expect(of("7")).toBe("Digit7");
  });

  it("is unknown for modifiers, symbols and everything else without a code", () => {
    for (const key of ["", "Shift", "Control", "Alt", "Meta", "ě", "*", "Dead", "Process", "F0", "F25"]) {
      expect(physicalCode({ code: "", key }), key).toBe("");
    }
  });
});
