import { describe, expect, it } from "vitest";
import {
  FRAME_CALL_CAPABILITIES,
  FRAME_RPC,
  frameThemeFragment,
  HostToFrameSchema,
  parseFrameRpcParams,
} from "./frame-protocol.ts";
import { PLUGIN_CAPABILITIES } from "./handshake.ts";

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

describe("renditions (capability frame.renditions)", () => {
  const init = {
    type: "init",
    protocolVersion: 2,
    token: "page-token-0123456789abcdef",
    pluginId: "image-viewer",
    slot: "viewer",
    theme: {},
    locale: "en",
    appKeys: [],
  };

  it("lets init carry the opened file's rendition, placeholder and pixel size", () => {
    const rendition = {
      url: "https://x/api/v1/fs/rendition?token=a",
      edge: 2048,
      pixelSize: { width: 4000, height: 3000 },
      placeholder: { format: "thumbhash", value: "1QcSHQRnh493V4dIh4eXh1h4kJUI" },
    };
    expect(HostToFrameSchema.parse({ ...init, rendition })).toMatchObject({ rendition });
    // No URL: the page shows the original; the placeholder may still come.
    expect(HostToFrameSchema.safeParse({ ...init, rendition: {} }).success).toBe(true);
    expect(
      HostToFrameSchema.safeParse({
        ...init,
        rendition: { ...rendition, pixelSize: { width: 0, height: 1 } },
      }).success,
    ).toBe(false);
    expect(HostToFrameSchema.safeParse({ ...init, rendition: { ...rendition, other: 1 } }).success).toBe(
      false,
    );
  });

  it("validates the rendition.url call's params and result", () => {
    const path = { rootId: "media", segments: ["a.jpg"] };
    expect(parseFrameRpcParams("rendition.url", { path, edge: 1920 })).toEqual({ path, edge: 1920 });
    expect(parseFrameRpcParams("rendition.url", { path, edge: 0 })).toBeUndefined();
    expect(parseFrameRpcParams("rendition.url", { path, edge: 1.5 })).toBeUndefined();
    expect(parseFrameRpcParams("rendition.url", { path })).toBeUndefined();
    const { result } = FRAME_RPC["rendition.url"];
    expect(result.safeParse({ url: "u", edge: 1024 }).success).toBe(true);
    expect(result.safeParse({ url: "", edge: 1024 }).success).toBe(false);
    expect(FRAME_CALL_CAPABILITIES["rendition.url"]).toBe("frame.renditions");
    expect(PLUGIN_CAPABILITIES).toContain("frame.renditions");
  });
});
