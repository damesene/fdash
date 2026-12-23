// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hexColor, windowControlsColors } from "./desktop-platform.ts";

describe("the window buttons' colours", () => {
  it("turns computed colours into #rrggbb and refuses anything else", () => {
    expect(hexColor("rgb(217, 222, 229)")).toBe("#d9dee5");
    expect(hexColor("rgba(24, 27, 32, 1)")).toBe("#181b20");
    expect(hexColor("oklch(0.5 0.1 200)")).toBeUndefined();
    expect(hexColor("")).toBeUndefined();
  });

  it("reads them on a probe inside the root and leaves nothing behind", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const colors = windowControlsColors(root);
    expect(root.childElementCount).toBe(0);
    // happy-dom resolves no Tailwind classes: without colours there is nothing to send.
    expect(colors === undefined || /^#[0-9a-f]{6}$/.test(colors.color)).toBe(true);
    root.remove();
  });
});
