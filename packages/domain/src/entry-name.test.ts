import { describe, expect, it } from "vitest";
import { isHiddenName, parseEntryName, splitExtension } from "./entry-name.ts";
import { unwrap } from "./result.ts";

describe("parseEntryName", () => {
  it.each(["a", "Alien (1979).mkv", ".hidden", "with\\backslash", "trailing.", "CON", "x".repeat(300)])(
    "accepts %j (platform rules belong to adapters)",
    (value) => {
      expect(parseEntryName(value).ok).toBe(true);
    },
  );

  it.each(["", ".", "..", "a/b", "nul\u0000", "\uDC00lone"])("rejects %j as INVALID_NAME", (value) => {
    const result = parseEntryName(value);
    expect(result.ok ? undefined : result.error.code).toBe("INVALID_NAME");
  });
});

describe("entry name helpers", () => {
  it("treats names starting with a dot as hidden", () => {
    expect(isHiddenName(unwrap(parseEntryName(".git")))).toBe(true);
    expect(isHiddenName(unwrap(parseEntryName("git")))).toBe(false);
  });

  it.each([
    ["movie.final.mkv", "movie.final", ".mkv"],
    ["README", "README", ""],
    [".bashrc", ".bashrc", ""],
    ["archive.", "archive", "."],
  ])("splits %j into %j and %j", (value, stem, ext) => {
    expect(splitExtension(unwrap(parseEntryName(value)))).toEqual({ stem, ext });
  });
});
