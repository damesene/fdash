import { describe, expect, it } from "vitest";
import { checkInlineRename } from "./inline-rename-check.ts";

describe("checkInlineRename", () => {
  const siblings = ["a.txt", "b.txt", "Docs"];

  it("renames to a new name", () => {
    expect(checkInlineRename("z.txt", "a.txt", siblings)).toEqual({ kind: "rename", name: "z.txt" });
  });

  it("does nothing for the unchanged name", () => {
    expect(checkInlineRename("a.txt", "a.txt", siblings)).toEqual({ kind: "unchanged" });
  });

  it("refuses a name another entry has", () => {
    expect(checkInlineRename("b.txt", "a.txt", siblings)).toEqual({ kind: "exists" });
    // Names are compared byte for byte, never normalised or case folded.
    expect(checkInlineRename("docs", "a.txt", siblings)).toEqual({ kind: "rename", name: "docs" });
  });

  it("refuses what cannot be a name", () => {
    for (const text of ["", "  ", ".", "..", "a/b", "a\0b"]) {
      expect(checkInlineRename(text, "a.txt", siblings)).toEqual({ kind: "invalid" });
    }
  });

  it("keeps the text as typed (no trimming or normalisation)", () => {
    const decomposed = "e\u0301.txt";
    expect(checkInlineRename(decomposed, "a.txt", siblings)).toEqual({ kind: "rename", name: decomposed });
    expect(checkInlineRename(" z.txt", "a.txt", siblings)).toEqual({ kind: "rename", name: " z.txt" });
  });
});
