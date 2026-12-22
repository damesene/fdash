import type { PluginDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { mayOpenAsFolder } from "./mount-match.ts";

function plugin(status: PluginDto["status"], extensions: string[]): PluginDto {
  return {
    id: "archive-zip",
    name: "ZIP archives",
    version: "1.0.0",
    source: "builtin",
    status,
    permissions: { fs: "read", network: [] },
    commands: [],
    vfsProviders: [{ id: "archive-zip.zip", label: "ZIP archive", extensions }],
  };
}

const file = (...segments: VfsPathDto["segments"]): VfsPathDto => ({ rootId: "media", segments });

describe("mayOpenAsFolder", () => {
  it("is true only for a name ending with an extension of an enabled provider", () => {
    const plugins = [plugin("enabled", [".zip", ".tar.gz"])];
    expect(mayOpenAsFolder(plugins, file("docs", "Photos.ZIP"))).toBe(true);
    expect(mayOpenAsFolder(plugins, file("backup.tar.gz"))).toBe(true);
    expect(mayOpenAsFolder(plugins, file("hello.txt"))).toBe(false);
    expect(mayOpenAsFolder(plugins, file("zip"))).toBe(false);
    // A name that is only the extension is a hidden file without one, as the core decides.
    expect(mayOpenAsFolder(plugins, file(".zip"))).toBe(false);
  });

  it("ignores providers of plugins that are not enabled, and plugins without providers", () => {
    expect(mayOpenAsFolder([plugin("disabled", [".zip"])], file("a.zip"))).toBe(false);
    const { vfsProviders: _none, ...without } = plugin("enabled", [".zip"]);
    expect(mayOpenAsFolder([without], file("a.zip"))).toBe(false);
  });

  it("asks the core while the list is unknown or the name is not text", () => {
    expect(mayOpenAsFolder(undefined, file("hello.txt"))).toBe(true);
    expect(mayOpenAsFolder([plugin("enabled", [".zip"])], file({ bytes: "/w==" }))).toBe(true);
  });
});
