import { describe, expect, it } from "vitest";
import { testPluginManifest } from "../testing/plugin-fakes.ts";
import { checkManifest } from "./check-manifest.ts";

const offer = { sdkVersions: ["0.1.0"], capabilities: ["commands", "kv.user"] };
const base = testPluginManifest("acme-zip");

describe("manifest rules beyond the schema", () => {
  it("accepts a plugin that fits this fdash", () => {
    expect(checkManifest(base, offer)).toEqual([]);
  });

  it("requires the plugin id as prefix of qualified contribution ids", () => {
    const manifest = testPluginManifest("acme-zip", {
      contributes: {
        ...base.contributes,
        commands: [{ id: "other.pack", title: "Pack", placements: ["palette"], keys: [], variants: [] }],
        columns: [{ id: "acme-zip.size", title: "Size", type: "number" }],
      },
    });
    expect(checkManifest(manifest, offer)).toEqual(["commands id 'other.pack' must start with 'acme-zip.'"]);
  });

  it("refuses duplicate ids within a kind and file types without extension or MIME type", () => {
    const provider = { id: "zip", label: "Zip", extensions: [".zip"], signatures: [] };
    const manifest = testPluginManifest("acme-zip", {
      contributes: {
        ...base.contributes,
        vfsProviders: [provider, provider],
        fileTypes: [{ id: "archive", title: "Archive", extensions: [], mimeTypes: [], icon: "a.svg" }],
      },
    });
    expect(checkManifest(manifest, offer)).toEqual([
      "vfsProviders id 'zip' is declared twice",
      "file type 'archive' needs an extension or a MIME type",
    ]);
  });

  it("needs every page in a folder of its own, since only page folders are served", () => {
    const viewer = (page: string) => ({
      id: "acme-zip.info",
      title: "Info",
      page,
      fileTypes: [],
      extensions: [".zip"],
      mimeTypes: [],
      mobile: true,
    });
    const at = (page: string) =>
      checkManifest(
        testPluginManifest("acme-zip", { contributes: { ...base.contributes, viewers: [viewer(page)] } }),
        offer,
      );
    expect(at("ui/info.html")).toEqual([]);
    expect(at("info.html")).toEqual([
      "page 'info.html' of 'acme-zip.info' must be in a folder (such as 'ui/')",
    ]);
  });

  it("gives the download role only to an operation writing one file, of a plugin naming the capability", () => {
    const download = { label: "Zip archive", extension: ".zip", mime: "application/zip" };
    const manifest = testPluginManifest("acme-zip", {
      contributes: {
        ...base.contributes,
        operations: [
          { id: "pack", title: "Pack", output: "file", download },
          { id: "unpack", title: "Unpack", output: "directory", download },
        ],
      },
    });
    expect(checkManifest(manifest, offer)).toEqual([
      "operation 'pack' has the download role without the capability operation.download",
      "operation 'unpack' has the download role but does not write one file",
      "operation 'unpack' has the download role without the capability operation.download",
    ]);
    const declared = { ...manifest, capabilities: { requires: [], uses: ["operation.download"] } };
    expect(checkManifest(declared, offer)).toEqual([
      "operation 'unpack' has the download role but does not write one file",
    ]);
  });

  it("checks the SDK range against the implemented SDK versions", () => {
    expect(checkManifest(testPluginManifest("a", { sdk: "^0.2.0" }), offer)).toEqual([
      "requires SDK ^0.2.0; this fdash implements 0.1.0",
    ]);
    expect(checkManifest(testPluginManifest("a", { sdk: "^0.1.0 || ^0.2.0" }), offer)).toEqual([]);
    expect(checkManifest(testPluginManifest("a", { sdk: "latest" }), offer)).toEqual([
      "SDK range 'latest' is not supported",
    ]);
  });

  it("names the required capabilities this fdash does not offer, and ignores optional ones", () => {
    const manifest = testPluginManifest("a", {
      capabilities: { requires: ["commands", "vfs.provider", "archive.write"], uses: ["frame.v1"] },
    });
    expect(checkManifest(manifest, offer)).toEqual([
      "requires capabilities this fdash does not offer: vfs.provider, archive.write",
    ]);
  });

  it("matches the server entry with the runtime", () => {
    expect(
      checkManifest(testPluginManifest("a", { entry: { server: "p.wasm", runtime: "js" } }), offer),
    ).toEqual(["server entry 'p.wasm' does not match runtime 'js'"]);
    expect(
      checkManifest(testPluginManifest("a", { entry: { server: "p.wasm", runtime: "wasm" } }), offer),
    ).toEqual([]);
    expect(checkManifest(testPluginManifest("a", { entry: { runtime: "js" } }), offer)).toEqual([]);
  });
});
