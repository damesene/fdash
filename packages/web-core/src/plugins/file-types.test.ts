import type { PluginDto, PluginFileTypeDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { mimeTypeOf } from "./file-match.ts";
import { fileTypeTable, resolveFileType } from "./file-types.ts";

function plugin(
  id: string,
  types: readonly Partial<PluginFileTypeDto>[],
  extra: Partial<PluginDto> = {},
): PluginDto {
  return {
    id,
    name: id,
    version: "1.0.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "none", network: [] },
    commands: [],
    fileTypes: types.map((type, index) => ({
      id: `t${index}`,
      title: `${id} ${index}`,
      extensions: [],
      mimeTypes: [],
      iconSvg: `<svg id="${id}"/>`,
      ...type,
    })),
    ...extra,
  };
}

describe("resolveFileType", () => {
  const builtin = plugin("file-types", [
    { id: "text", extensions: [".txt"] },
    { id: "image", mimeTypes: ["image/*"] },
    { id: "archive", extensions: [".gz"] },
    { id: "tarball", extensions: [".tar.gz"] },
  ]);

  it("matches by extension, the longest first, then by MIME type", () => {
    const table = fileTypeTable([builtin]);
    expect(resolveFileType("a.TXT", table)?.id).toBe("text");
    expect(resolveFileType("photo.jpeg", table)?.id).toBe("image");
    expect(resolveFileType("backup.tar.gz", table)?.id).toBe("tarball");
    expect(resolveFileType("data.gz", table)?.id).toBe("archive");
    expect(resolveFileType("noext", table)).toBeUndefined();
  });

  it("lets plugins override the built-in types, and the user's choice override both", () => {
    const own = plugin("my-types", [{ id: "notes", extensions: [".txt"] }], { source: "installed" });
    const table = fileTypeTable([builtin, own]);
    expect(resolveFileType("a.txt", table)).toMatchObject({ id: "notes", pluginId: "my-types" });
    expect(resolveFileType("a.txt", table, { ".txt": "text" })).toMatchObject({
      id: "text",
      pluginId: "file-types",
    });
    expect(resolveFileType("a.txt", table, { ".txt": "unknown" })?.id).toBe("notes");
  });

  it("ignores the types of a disabled plugin", () => {
    const table = fileTypeTable([{ ...builtin, status: "disabled" }]);
    expect(resolveFileType("a.txt", table)).toBeUndefined();
  });

  it("guesses MIME types from common extensions only", () => {
    expect(mimeTypeOf("a.PNG")).toBe("image/png");
    expect(mimeTypeOf("a.weird")).toBeUndefined();
    expect(mimeTypeOf(".png")).toBeUndefined();
  });
});
