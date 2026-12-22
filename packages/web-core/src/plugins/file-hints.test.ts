import type { PluginDto, PluginFileTypeDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { Row } from "../listing/listing-view.ts";
import { hintItems, mayHaveRendition, needsProbe, probedType } from "./file-hints.ts";
import { fileTypeTable, rowIcon } from "./file-types.ts";
import { viewersFor } from "./viewers.ts";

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

const type = (id: string, extensions: string[], content?: NonNullable<PluginFileTypeDto["content"]>) => ({
  id,
  title: id,
  extensions,
  mimeTypes: [],
  iconSvg: ICON,
  ...(content === undefined ? {} : { content }),
});

const plugins: readonly PluginDto[] = [
  plugin("file-types", {
    fileTypes: [
      type("video", [".mkv", ".ts"], [{ priority: 60, magic: [{ offset: 0, hex: "47" }] }]),
      type("text", [".txt", ".ts"], [{ priority: 10, text: true }]),
      type("image", [".png", ".jpg"], [{ priority: 50, magic: [{ offset: 0, hex: "ffd8ff" }] }]),
    ],
  }),
  plugin("renditions", { renditions: [{ id: "image", fileTypes: [], extensions: [".jpg", ".png"] }] }),
  plugin("text-viewer", {
    viewers: [
      {
        id: "text",
        title: "Text",
        page: "t.html",
        fileTypes: ["text"],
        extensions: [".ts"],
        mimeTypes: [],
        mobile: true,
      },
    ],
  }),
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

describe("file hints (ADR-0034)", () => {
  it("probes files without an extension and extensions several types claim, nothing else", () => {
    expect(needsProbe("README", table)).toBe(true);
    expect(needsProbe("clip.ts", table)).toBe(true);
    expect(needsProbe("notes.txt", table)).toBe(false);
    expect(needsProbe("photo.jpg", table)).toBe(false);
    expect(needsProbe("data.bin", table)).toBe(false);
    // Without content rules nothing is probed.
    expect(needsProbe("README", fileTypeTable([plugin("p", { fileTypes: [type("text", [".txt"])] })]))).toBe(
      false,
    );
  });

  it("asks for renditions only of files a rendition plugin may cover, and only with thumbnails on", () => {
    expect(mayHaveRendition("a.JPG", plugins, table)).toBe(true);
    expect(mayHaveRendition("a.txt", plugins, table)).toBe(false);
    const rows = [row(".."), row("a.jpg"), row("b.txt"), row("README"), row("photos", "directory")];
    rows[0] = { ...row(".."), kind: "parent" };
    expect(
      hintItems(rows, plugins, table, true).map((item) => [
        item.path.segments[0],
        item.probe,
        item.rendition,
      ]),
    ).toEqual([
      ["a.jpg", false, true],
      ["README", true, true],
    ]);
    expect(hintItems(rows, plugins, table, false).map((item) => item.path.segments[0])).toEqual(["README"]);
  });

  it("shows a neutral icon until the probe answers, then the probed type", () => {
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, undefined) })).toEqual({ icon: "file" });
    expect(
      rowIcon(row("clip.ts"), table, { probed: probedType(true, { contentType: "text" }) }),
    ).toMatchObject({
      fileType: { id: "text" },
    });
    expect(
      rowIcon(row("clip.ts"), table, { probed: probedType(true, { contentType: "video" }) }),
    ).toMatchObject({
      fileType: { id: "video" },
    });
    // No rule matched or the file could not be read: the type by extension.
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, { contentType: null }) })).toMatchObject(
      {
        fileType: { id: "video" },
      },
    );
    expect(probedType(true, { error: "NOT_FOUND" })).toEqual({ state: "known", id: null });
    expect(probedType(false, undefined)).toBeUndefined();
  });

  it("keeps .ts with the text viewer until the probe says it is a video", () => {
    const query = { name: "clip.ts", input: "fine" as const, fileTypes: table, choices: {} };
    expect(viewersFor(plugins, query).viewers.map((viewer) => viewer.id)).toEqual(["text"]);
    expect(viewersFor(plugins, { ...query, contentType: "text" }).viewers.map((viewer) => viewer.id)).toEqual(
      ["text"],
    );
    expect(viewersFor(plugins, { ...query, contentType: "video" }).viewers).toEqual([]);
  });
});
