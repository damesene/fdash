import { describe, expect, it } from "vitest";
import { formatPathText, ROOTS_TEXT } from "./path-text.ts";

describe("formatPathText", () => {
  it("writes the Unix-like text form: the root id is the first segment", () => {
    expect(ROOTS_TEXT).toBe("/");
    expect(formatPathText({ rootId: "media", segments: [] })).toBe("/media");
    expect(formatPathText({ rootId: "media", segments: ["Deep", "level 1"] })).toBe("/media/Deep/level 1");
  });

  it("keeps the mount syntax after the source and escapes names", () => {
    const source = { rootId: "media", segments: ["a.zip"] };
    expect(
      formatPathText({ rootId: "media", mount: { source, providerId: "acme-zip.zip" }, segments: [] }),
    ).toBe("/media/a.zip//acme-zip.zip:/");
    expect(
      formatPathText({
        rootId: "media",
        mount: { source, providerId: "acme-zip.zip" },
        segments: ["dir", "a/b:c%", { bytes: "Yf8=" }],
      }),
    ).toBe("/media/a.zip//acme-zip.zip:/dir/a%2Fb%3Ac%25/a%FF");
  });
});
