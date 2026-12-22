import { describe, expect, it } from "vitest";
import { frameThemeFragment, HostToFrameSchema } from "./frame-protocol.ts";

describe("frameThemeFragment", () => {
  it("puts the theme tokens in a URL fragment, names and values URI-encoded", () => {
    expect(
      frameThemeFragment({
        "--fd-fg": "oklch(0.2 0 0)",
        "--fd-font-sans": '"Inter", system-ui, sans-serif',
        "--fd-space": "4px",
      }),
    ).toBe(
      "#--fd-fg=oklch(0.2%200%200)&--fd-font-sans=%22Inter%22%2C%20system-ui%2C%20sans-serif&--fd-space=4px",
    );
  });

  it("leaves out what the protocol refuses, and is empty without tokens", () => {
    expect(frameThemeFragment({ color: "red", "--fd-X": "1", "--fd-long": "x".repeat(201) })).toBe("");
    expect(frameThemeFragment({})).toBe("");
    expect(frameThemeFragment({ "--fd-a": "a&b=c", "--evil": "1" })).toBe("#--fd-a=a%26b%3Dc");
  });
});

describe("init", () => {
  it("may carry the opened file's content URL, as file.url answers it", () => {
    const init = {
      type: "init",
      protocolVersion: 2,
      token: "page-token-0123456789abcdef",
      pluginId: "text-viewer",
      slot: "viewer",
      theme: {},
      locale: "en",
      appKeys: [],
      fileUrl: { url: "https://x/cap?token=a", expiresInSeconds: 3600 },
    };
    expect(HostToFrameSchema.parse(init)).toMatchObject({ fileUrl: init.fileUrl });
    expect(HostToFrameSchema.safeParse({ ...init, fileUrl: { url: "", expiresInSeconds: 0 } }).success).toBe(
      false,
    );
  });
});
