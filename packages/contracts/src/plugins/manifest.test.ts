import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  FormSchemaSchema,
  newerManifestVersion,
  PluginApiRangeSchema,
  PluginManifestSchema,
  parsePluginManifest,
  renamedManifestField,
} from "./manifest.ts";

/** The movie organizer of brief 8.2, plus the OQ-7 file type and viewer contributions. */
const movieOrganizer = {
  id: "movie-organizer",
  name: "Movie Organizer",
  version: "1.0.0",
  api: "^0.1.0",
  description: "Moves loose movie files into properly named folders using online metadata.",
  entry: { server: "server.js" },
  activation: ["onCommand:movie-organizer.organize", "onColumn:movie-organizer.year"],
  permissions: { fs: "read", network: ["api.themoviedb.org", "image.tmdb.org"] },
  contributes: {
    commands: [
      {
        id: "movie-organizer.organize",
        title: "Organize movies",
        placements: ["contextMenu", "actionDialog", "palette"],
        when: "selectionCount > 0 && rootWritable",
      },
    ],
    columns: [{ id: "movie-organizer.year", title: "Year", type: "number" }],
    settings: {
      type: "object",
      properties: {
        apiKey: { type: "string", secret: true },
        folderTemplate: { type: "string", default: "{title} ({year})" },
      },
    },
  },
};

const parse = (manifest: unknown) => parsePluginManifest(manifest);
const accepts = (manifest: unknown) => parse(manifest).success;
const withContributions = (contributes: object) => ({ ...movieOrganizer, contributes });

describe("plugin manifest", () => {
  it("reads the brief's example with defaults for everything left out", () => {
    const parsed = parse(movieOrganizer);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.manifestVersion).toBe(1);
    expect(parsed.data.entry).toEqual({ server: "server.js", runtime: "js" });
    expect(parsed.data.capabilities).toEqual({ requires: [], uses: [] });
    expect(parsed.data.contributes.fileTypes).toEqual([]);
    expect(parsed.data.contributes.commands[0]?.keys).toEqual([]);
  });

  it("names the capabilities a plugin needs and the runtime of its server code", () => {
    const parsed = parse({
      ...movieOrganizer,
      entry: { server: "plugin.wasm", runtime: "wasm" },
      capabilities: { requires: ["tasks", "kv.user"], uses: ["frame.v1"] },
    });
    expect(parsed.data?.capabilities.requires).toEqual(["tasks", "kv.user"]);
    expect(parsed.data?.entry.runtime).toBe("wasm");
    expect(accepts({ ...movieOrganizer, capabilities: { requires: ["KV User"] } })).toBe(false);
    expect(accepts({ ...movieOrganizer, entry: { server: "server.js", runtime: "python" } })).toBe(false);
  });

  it("keeps the server entry inside the plugin folder", () => {
    for (const server of ["../server.js", "/abs/server.js", "dist/../../x.js", "server.ts", "server"]) {
      expect(accepts({ ...movieOrganizer, entry: { server } }), server).toBe(false);
    }
    for (const server of ["server.js", "dist/server.mjs", "rust/plugin.wasm"]) {
      expect(accepts({ ...movieOrganizer, entry: { server } }), server).toBe(true);
    }
  });

  it("accepts API ranges of the supported grammar only", () => {
    for (const range of ["^0.1.0", "~0.1.2", "0.1.0", ">=0.1.0 <0.3.0", "^0.1.0 || ^1.0.0", "*"]) {
      expect(PluginApiRangeSchema.safeParse(range).success, range).toBe(true);
    }
    for (const range of ["latest", "^0.1", "0.1.x", "", ">= 0.1.0", "workspace:*"]) {
      expect(PluginApiRangeSchema.safeParse(range).success, range).toBe(false);
    }
  });

  it("accepts the known activation events only", () => {
    expect(accepts({ ...movieOrganizer, activation: ["onVfsProvider:zip"] })).toBe(true);
    for (const event of ["*", "onStartup", "onCommand:", "onFileOpen:x"]) {
      expect(accepts({ ...movieOrganizer, activation: [event] }), event).toBe(false);
    }
  });

  it("refuses network permissions that are not host names", () => {
    expect(accepts({ ...movieOrganizer, permissions: { network: ["*.tmdb.org", "localhost:8080"] } })).toBe(
      true,
    );
    for (const host of ["https://api.themoviedb.org", "api.themoviedb.org/path", ""]) {
      expect(accepts({ ...movieOrganizer, permissions: { network: [host] } }), host).toBe(false);
    }
  });

  it("declares file types with icons, and viewers by file type (OQ-7)", () => {
    const parsed = parse(
      withContributions({
        fileTypes: [
          {
            id: "text",
            title: "Text",
            extensions: [".txt", ".md"],
            mimeTypes: ["text/*"],
            icon: "icons/text.svg",
          },
        ],
        viewers: [
          {
            id: "movie-organizer.text",
            title: "Text",
            page: "ui/text.html",
            fileTypes: ["text"],
            mobile: true,
          },
        ],
      }),
    );
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.contributes.viewers[0]?.fileTypes).toEqual(["text"]);
    const icon = (path: string) =>
      accepts(
        withContributions({ fileTypes: [{ id: "text", title: "T", extensions: [".txt"], icon: path }] }),
      );
    expect(icon("icons/text.svg")).toBe(true);
    for (const path of ["icons/text.png", "../text.svg", "/text.svg"]) expect(icon(path), path).toBe(false);
  });

  it("declares forms and reports with qualified ids", () => {
    expect(
      accepts(
        withContributions({
          forms: [
            {
              id: "movie-organizer.options",
              title: "Options",
              schema: { type: "object", properties: { dryRun: { type: "boolean" } }, required: ["dryRun"] },
            },
          ],
          reports: [
            {
              id: "movie-organizer.uncertain",
              title: "Uncertain matches",
              columns: [
                { id: "file", title: "File", type: "path" },
                { id: "score", title: "Score", type: "number" },
              ],
            },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      accepts(withContributions({ commands: [{ id: "organize", title: "O", placements: ["palette"] }] })),
    ).toBe(false);
  });

  it("limits forms to the JSON Schema subset the core renders", () => {
    const form = (properties: object) => FormSchemaSchema.safeParse({ type: "object", properties }).success;
    expect(
      form({
        name: { type: "string", minLength: 1 },
        level: { type: "integer", minimum: 0, maximum: 9, default: 5 },
        mode: { type: "string", enum: ["fast", "best"] },
        tags: { type: "array", items: { type: "string" } },
        ok: { type: "boolean" },
      }),
    ).toBe(true);
    expect(form({ nested: { type: "object", properties: {} } })).toBe(false);
    expect(form({ list: { type: "array", items: { type: "number" } } })).toBe(false);
    expect(form({ "bad name": { type: "string" } })).toBe(false);
    expect(form({ ref: { $ref: "#/x" } })).toBe(false);
  });

  it("tells a manifest of a newer format apart from an invalid one", () => {
    expect(newerManifestVersion({ ...movieOrganizer, manifestVersion: 2 })).toBe(2);
    expect(newerManifestVersion({ ...movieOrganizer, manifestVersion: 1 })).toBeUndefined();
    expect(newerManifestVersion(movieOrganizer)).toBeUndefined();
    expect(newerManifestVersion("manifest")).toBeUndefined();
    expect(accepts({ ...movieOrganizer, manifestVersion: 2 })).toBe(false);
  });

  it("names the new name of a field that was renamed", () => {
    const { api, ...rest } = movieOrganizer;
    expect(renamedManifestField({ ...rest, sdk: api })).toContain("this field is now 'api'");
    expect(accepts({ ...rest, sdk: api })).toBe(false);
    expect(renamedManifestField(movieOrganizer)).toBeUndefined();
    expect(renamedManifestField("sdk")).toBeUndefined();
  });

  it("lists commands in shared categories, declared with a title and an optional icon", () => {
    const command = movieOrganizer.contributes.commands[0];
    const parsed = parse(
      withContributions({
        commands: [{ ...command, category: "media" }],
        categories: [{ id: "media", title: "Media", icon: "icons/media.svg" }],
      }),
    );
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.contributes.commands[0]?.category).toBe("media");
    expect(parsed.data?.contributes.categories).toEqual([
      { id: "media", title: "Media", icon: "icons/media.svg" },
    ]);
    // Optional: a manifest without categories reads as before.
    expect(parse(movieOrganizer).data?.contributes.categories).toEqual([]);
    expect(parse(movieOrganizer).data?.contributes.commands[0]?.category).toBeUndefined();
    // A category id is a shared short id, never prefixed with the plugin id.
    for (const category of ["movie-organizer.media", "Media", "", "-media", "a b"]) {
      expect(accepts(withContributions({ commands: [{ ...command, category }] })), category).toBe(false);
    }
    expect(accepts(withContributions({ categories: [{ id: "media", title: "" }] }))).toBe(false);
    expect(
      accepts(withContributions({ categories: [{ id: "media", title: "Media", icon: "../x.svg" }] })),
    ).toBe(false);
    expect(accepts(withContributions({ categories: [{ id: "media", title: "Media", icon: "x.png" }] }))).toBe(
      false,
    );
    expect(accepts(withContributions({ categories: [{ id: "media", title: "Media", order: 1 }] }))).toBe(
      false,
    );
  });

  it("converts the command categories to JSON Schema", () => {
    const schema = JSON.stringify(z.toJSONSchema(PluginManifestSchema, { io: "input" }));
    expect(schema).toContain('"categories"');
    expect(schema).toContain('"category"');
  });

  it("converts to JSON Schema with the form subset intact", () => {
    const schema = z.toJSONSchema(FormSchemaSchema, { io: "input" }) as {
      properties: Record<string, unknown>;
    };
    expect(Object.keys(schema.properties)).toEqual(["type", "title", "properties", "required"]);
  });
});
