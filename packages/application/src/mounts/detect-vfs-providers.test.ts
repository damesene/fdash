import type { ProviderId } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import type { VfsProviderDeclaration } from "../plugins.ts";
import { detectVfsProviders, signatureLength } from "./detect-vfs-providers.ts";

const declaration = (id: string, extensions: string[], signature?: number[]): VfsProviderDeclaration => ({
  providerId: id as ProviderId,
  pluginId: id.split(".")[0] ?? id,
  label: id,
  extensions,
  signatures: signature === undefined ? [] : [{ offset: 0, bytes: Uint8Array.from(signature) }],
});
const zip = declaration("acme.zip", [".zip", ".cbz"], [0x50, 0x4b, 0x03, 0x04]);
const tar = declaration("acme.tar", [".tar", ".tar.gz"]);
const sniffer = declaration("other.any", [], [0x50, 0x4b]);
const zipHead = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0]);

describe("detectVfsProviders", () => {
  it("matches by extension and confirms by signature, best match first", () => {
    expect(detectVfsProviders("A.ZIP", zipHead, [sniffer, zip]).map((d) => d.providerId)).toEqual([
      "acme.zip",
      "other.any",
    ]);
    expect(detectVfsProviders("x.tar.gz", new Uint8Array(), [zip, tar]).map((d) => d.providerId)).toEqual([
      "acme.tar",
    ]);
  });

  it("finds a renamed archive by its signature and rejects a fake one", () => {
    expect(detectVfsProviders("book.bin", zipHead, [zip]).map((d) => d.providerId)).toEqual(["acme.zip"]);
    expect(detectVfsProviders("fake.zip", Uint8Array.from([1, 2, 3, 4]), [zip])).toEqual([]);
  });

  it("does not treat a file named only like the extension as a match", () => {
    expect(detectVfsProviders(".tar", new Uint8Array(), [tar])).toEqual([]);
  });

  it("reads only as many bytes as the signatures need", () => {
    expect(signatureLength([zip, tar, sniffer])).toBe(4);
  });
});
