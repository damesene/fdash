import { describe, expect, it } from "vitest";
import { baseNameRange, toggledNameRange, wholeRange } from "./name-range.ts";

describe("baseNameRange", () => {
  it("selects the name before the last dot", () => {
    expect(baseNameRange("report.final.pdf", false)).toEqual({ start: 0, end: 12 });
    expect(baseNameRange("a.txt", false)).toEqual({ start: 0, end: 1 });
    expect(baseNameRange(".config.yaml", false)).toEqual({ start: 0, end: 7 });
    expect(baseNameRange("name.", false)).toEqual({ start: 0, end: 4 });
  });

  it("selects everything of a folder, a name without a dot and a dot file", () => {
    expect(baseNameRange("photos.2024", true)).toEqual({ start: 0, end: 11 });
    expect(baseNameRange("README", false)).toEqual({ start: 0, end: 6 });
    expect(baseNameRange(".bashrc", false)).toEqual({ start: 0, end: 7 });
    expect(baseNameRange("", false)).toEqual({ start: 0, end: 0 });
  });

  it("counts UTF-16 code units, as a text field does", () => {
    expect(baseNameRange("😀.png", false)).toEqual({ start: 0, end: 2 });
  });
});

describe("toggledNameRange", () => {
  it("toggles between the whole name and the base name", () => {
    const text = "report.final.pdf";
    const base = baseNameRange(text, false);
    const whole = toggledNameRange(text, false, base);
    expect(whole).toEqual(wholeRange(text));
    expect(toggledNameRange(text, false, whole)).toEqual(base);
  });

  it("selects the whole name from any other selection or caret", () => {
    expect(toggledNameRange("a.txt", false, { start: 2, end: 2 })).toEqual({ start: 0, end: 5 });
  });

  it("stays on the whole name when the name has no extension", () => {
    expect(toggledNameRange(".bashrc", false, wholeRange(".bashrc"))).toEqual(wholeRange(".bashrc"));
    expect(toggledNameRange("docs.old", true, wholeRange("docs.old"))).toEqual(wholeRange("docs.old"));
  });
});
