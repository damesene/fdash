import { describe, expect, it } from "vitest";
import { numberedName } from "./conflict.ts";
import { parseEntryName } from "./entry-name.ts";
import { unwrap } from "./result.ts";

describe("numberedName", () => {
  it.each([
    ["report.pdf", 2, "report (2).pdf"],
    ["report.pdf", 3, "report (3).pdf"],
    ["folder", 2, "folder (2)"],
    [".env", 2, ".env (2)"],
    ["a.tar.gz", 2, "a.tar (2).gz"],
  ])("numbers %j as %j", (value, n, expected) => {
    expect(numberedName(unwrap(parseEntryName(value)), n)).toBe(expected);
  });

  it("produces names that are valid entry names", () => {
    expect(parseEntryName(numberedName(unwrap(parseEntryName("x.y")), 10)).ok).toBe(true);
  });

  it("rejects numbers below 2 as a programmer error", () => {
    expect(() => numberedName(unwrap(parseEntryName("x")), 1)).toThrow(RangeError);
  });
});
