import { describe, expect, it } from "vitest";
import { imageSiblings, isImageName, stepIndex } from "./siblings.ts";

const entry = (displayName: string, kind = "file", isHidden = false) => ({
  path: displayName,
  displayName,
  kind,
  isHidden,
});

describe("imageSiblings", () => {
  it("keeps the folder's images in name order, numbers by value", () => {
    const entries = [
      entry("img10.png"),
      entry("notes.txt"),
      entry("img2.JPG"),
      entry("album.jpg", "directory"),
      entry("a.svg"),
      entry(".png"),
    ];
    expect(imageSiblings(entries, () => false).map((each) => each.displayName)).toEqual([
      "a.svg",
      "img2.JPG",
      "img10.png",
    ]);
  });

  it("leaves hidden images out unless one is shown", () => {
    const entries = [entry("a.png"), entry(".b.png", "file", true), entry(".c.png", "file", true)];
    expect(
      imageSiblings(entries, (each) => each.displayName === ".b.png").map((each) => each.displayName),
    ).toEqual([".b.png", "a.png"]);
  });

  it("names images by extension, case-insensitively", () => {
    expect(["a.webp", "b.AVIF", "c.heic", "d.svg", ".gif"].map(isImageName)).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
  });
});

describe("stepIndex", () => {
  it("steps within the folder and stops at its ends", () => {
    expect(stepIndex(0, 3, 1)).toBe(1);
    expect(stepIndex(2, 3, 1)).toBe(2);
    expect(stepIndex(0, 3, -1)).toBe(0);
    expect(stepIndex(1, 3, "last")).toBe(2);
    expect(stepIndex(2, 3, "first")).toBe(0);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
});
