import type { PluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { Row } from "../../listing/listing-view.ts";
import { fileTypeTable } from "../../plugins/file-types.ts";
import { mayHaveRendition, renditionItems } from "./rendition-items.ts";

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24z"/></svg>';

function plugin(id: string, patch: Partial<PluginDto>): PluginDto {
  return {
    id,
    name: id,
    version: "1.0.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "read", network: [] },
    commands: [],
    ...patch,
  };
}

const plugins: readonly PluginDto[] = [
  plugin("file-types", {
    fileTypes: [
      {
        id: "video",
        title: "video",
        extensions: [".mkv", ".ts"],
        mimeTypes: [],
        iconSvg: ICON,
        content: [{ priority: 60, magic: [{ offset: 0, hex: "47" }] }],
      },
      {
        id: "text",
        title: "text",
        extensions: [".txt", ".ts"],
        mimeTypes: [],
        iconSvg: ICON,
        content: [{ priority: 10, text: true }],
      },
      { id: "image", title: "image", extensions: [".heic"], mimeTypes: [], iconSvg: ICON },
    ],
  }),
  plugin("renditions", { renditions: [{ id: "image", fileTypes: ["image"], extensions: [".jpg", ".png"] }] }),
];
const table = fileTypeTable(plugins);

function row(name: string, kind: Row["kind"] = "file"): Row {
  return {
    name,
    displayName: name,
    kind,
    size: 1,
    mtimeMs: 0,
    path: { rootId: "work", segments: [name] },
  } as Row;
}

describe("thumbnail requests (ADR-0034)", () => {
  it("names files a rendition plugin covers by extension or by type", () => {
    expect(mayHaveRendition("a.JPG", plugins, table)).toBe(true);
    expect(mayHaveRendition("b.heic", plugins, table)).toBe(true);
    expect(mayHaveRendition("a.txt", plugins, table)).toBe(false);
    expect(mayHaveRendition("a.jpg", [{ ...plugins[1], status: "disabled" } as PluginDto], table)).toBe(
      false,
    );
  });

  it("asks for covered files and files the probe decides, never folders or the parent row", () => {
    const rows = [
      { ...row(".."), kind: "parent" } as Row,
      row("a.jpg"),
      row("b.txt"),
      row("README"),
      row("photos.jpg", "directory"),
    ];
    expect(renditionItems(rows, plugins, table).map((item) => [item.path.segments[0], item.probe])).toEqual([
      ["a.jpg", false],
      ["README", true],
    ]);
  });
});
