import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addressNamesFolder, addressOf, pathTextOfAddress } from "./folder-address.ts";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 with padding, as names that are not UTF-8 travel on the wire. */
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[at], bytes[at + 1], bytes[at + 2]];
    const chunk = (a << 16) | (b << 8) | c;
    const chars = [18, 12, 6, 0].map((shift) => BASE64[(chunk >> shift) & 63] ?? "");
    const kept = Math.min(4, bytes.length - at + 1);
    text += chars.slice(0, kept).join("") + "=".repeat(4 - kept);
  }
  return text;
}

const deep: VfsPathDto = { rootId: "media", segments: ["Deep", "level 1"] };

describe("folder addresses", () => {
  it("puts the text form into ?path=, the roots overview at the bare page", () => {
    expect(addressOf(null)).toBe("/");
    expect(addressOf({ rootId: "media", segments: [] })).toBe("/?path=/media");
    expect(addressOf(deep)).toBe("/?path=/media/Deep/level%201");
    const zip = {
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "acme-zip.zip" },
      segments: ["dir"],
    };
    // The `//` of a mount stays in the query, where proxies do not merge slashes.
    expect(addressOf(zip)).toBe("/?path=/media/a.zip//acme-zip.zip:/dir");
  });

  it("tells an address naming a folder from the bare page", () => {
    expect(addressNamesFolder("/?path=/work")).toBe(true);
    expect(addressNamesFolder("/?x=1&path=/")).toBe(true);
    expect(addressNamesFolder("/")).toBe(false);
    expect(addressNamesFolder("/?path=")).toBe(false);
    expect(addressNamesFolder("/#path=/work")).toBe(false);
  });

  it("encodes the characters a query gives a meaning (%, #, &, +, ?) once more", () => {
    const odd: VfsPathDto = { rootId: "work", segments: ["50% off #1?", "a&b+c", "a/b:c"] };
    const address = addressOf(odd);
    expect(address).toBe("/?path=/work/50%2525%20off%20%231%3F/a%26b%2Bc/a%252Fb%253Ac");
    expect(pathTextOfAddress(address)).toBe(formatPathText(odd));
  });

  it("reads the text back from any folder address, lossless for every name", async () => {
    const name = fc.oneof(
      fc.string({ minLength: 1, unit: "grapheme" }).filter((text) => text !== "." && text !== ".."),
      fc.uint8Array({ minLength: 1, maxLength: 6 }).map((bytes) => ({ bytes: base64(bytes) })),
    );
    await fc.assert(
      fc.property(fc.array(name, { maxLength: 4 }), (segments) => {
        const path: VfsPathDto = { rootId: "media", segments };
        expect(pathTextOfAddress(addressOf(path))).toBe(formatPathText(path));
      }),
    );
  });

  it("reads an address without the parameter as the roots overview and ignores other parameters", () => {
    expect(pathTextOfAddress("/")).toBe("/");
    expect(pathTextOfAddress("/?path=")).toBe("/");
    expect(pathTextOfAddress("/?share=abc")).toBe("/");
    expect(pathTextOfAddress("/?share=abc&path=/media/Deep/")).toBe("/media/Deep/");
    expect(pathTextOfAddress("/?path=/media#top")).toBe("/media");
    expect(pathTextOfAddress("/?path=/bad%E0%A4%A")).toBeUndefined();
    // A form-encoded copy (a URL serialiser wrote it) reads the same.
    expect(pathTextOfAddress("/?path=%2Fmedia%2FDeep%2Flevel+1")).toBe("/media/Deep/level 1");
  });
});
