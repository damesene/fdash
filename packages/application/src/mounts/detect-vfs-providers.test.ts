import type { ProviderId } from "@fdash-app/domain";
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

const ids = (list: readonly VfsProviderDeclaration[]) => list.map((d) => d.providerId);

describe("detectVfsProviders", () => {
  it("opens on Enter only when the extension matches, signature matches first", () => {
    const zipLike = declaration("other.zip", [".zip"]);
    expect(ids(detectVfsProviders("A.ZIP", zipHead, [zipLike, zip, sniffer]).onEnter)).toEqual([
      "acme.zip",
      "other.zip",
    ]);
    expect(ids(detectVfsProviders("x.tar.gz", new Uint8Array(), [zip, tar]).onEnter)).toEqual(["acme.tar"]);
  });

  it("offers a signature-only match (a .docx is a zip) under Open as, never on Enter", () => {
    const found = detectVfsProviders("report.docx", zipHead, [zip]);
    expect(found.onEnter).toEqual([]);
    expect(ids(found.openAs)).toEqual(["acme.zip"]);
  });

  it("rejects a file with the extension but the wrong signature", () => {
    expect(detectVfsProviders("fake.zip", Uint8Array.from([1, 2, 3, 4]), [zip])).toEqual({
      onEnter: [],
      openAs: [],
    });
  });

  it("does not treat a file named only like the extension as a match", () => {
    expect(detectVfsProviders(".tar", new Uint8Array(), [tar]).onEnter).toEqual([]);
  });

  it("reads only as many bytes as the signatures need", () => {
    expect(signatureLength([zip, tar, sniffer])).toBe(4);
  });
});
