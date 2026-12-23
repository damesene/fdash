import type { PluginDto, PluginFileTypeDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { Row } from "../listing/listing-view.ts";
import { needsProbe, probedFiles, probedType } from "./file-hints.ts";
import { decideFileType, fileTypeTable, rowIcon } from "./file-types.ts";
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

describe("content probe in the list (ADR-0034)", () => {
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

  it("lists the files of rows that wait for the probe, with their revision", () => {
    const rows = [
      { ...row(".."), kind: "parent" } as Row,
      row("a.jpg"),
      row("README"),
      row("x.ts", "directory"),
    ];
    expect(probedFiles(rows, table)).toEqual([
      { path: { rootId: "work", segments: ["README"] }, size: 1, mtimeMs: 0 },
    ]);
  });

  it("shows a neutral icon until the probe answers, then the probed type", () => {
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, undefined) })).toEqual({ icon: "file" });
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, "text") })).toMatchObject({
      fileType: { id: "text" },
    });
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, "video") })).toMatchObject({
      fileType: { id: "video" },
    });
    // No rule matched or the file could not be read: the type by extension.
    expect(rowIcon(row("clip.ts"), table, { probed: probedType(true, null) })).toMatchObject({
      fileType: { id: "video" },
    });
    expect(probedType(false, undefined)).toBeUndefined();
  });

  it("decides a type once, and says whether the content or the name did", () => {
    expect(decideFileType("photo.txt", table, { probed: { state: "known", id: "image" } })).toMatchObject({
      pending: false,
      source: "content",
      fileType: { id: "image" },
    });
    expect(decideFileType("photo.txt", table, { probed: { state: "known", id: null } })).toMatchObject({
      source: "name",
      fileType: { id: "text" },
    });
    // A probed type no enabled plugin declares: the name decides.
    expect(decideFileType("photo.txt", table, { probed: { state: "known", id: "gone" } })).toMatchObject({
      source: "name",
    });
    expect(decideFileType("data.bin", table)).toEqual({ pending: false });
    expect(decideFileType("clip.ts", table, { probed: { state: "pending" } })).toEqual({ pending: true });
  });

  it("keeps .ts with the text viewer until the probe says it is a video", () => {
    const query = { name: "clip.ts", input: "fine" as const, fileTypes: table, choices: {} };
    expect(viewersFor(plugins, query).viewers.map((viewer) => viewer.id)).toEqual(["text"]);
    expect(viewersFor(plugins, { ...query, contentType: "text" }).viewers.map((viewer) => viewer.id)).toEqual(
      ["text"],
    );
    expect(viewersFor(plugins, { ...query, contentType: "video" }).viewers).toEqual([]);
    // A file with a wrong extension opens by its content's type: a viewer declaring no types opens
    // the types its extensions belong to alone (here: .jpg, only an image).
    const images = plugin("images", {
      viewers: [
        {
          id: "img",
          title: "Img",
          page: "i.html",
          fileTypes: [],
          extensions: [".jpg", ".ts"],
          mimeTypes: [],
          mobile: true,
        },
      ],
    });
    expect(
      viewersFor([...plugins, images], { ...query, name: "photo.txt", contentType: "image" }).viewers.map(
        (v) => v.id,
      ),
    ).toEqual(["img"]);
    expect(
      viewersFor([...plugins, images], { ...query, name: "a.mkv", contentType: "video" }).viewers,
    ).toEqual([]);
    expect(
      viewersFor(plugins, { ...query, name: "notes.jpg", contentType: "text" }).viewers.map((v) => v.id),
    ).toEqual(["text"]);
  });
});
