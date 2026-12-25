import type { PluginDto, PluginViewerDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { fileTypeTable } from "./file-types.ts";
import { viewerById, viewersFor } from "./viewers.ts";

function plugin(
  id: string,
  viewers: readonly Partial<PluginViewerDto>[],
  extra: Partial<PluginDto> = {},
): PluginDto {
  return {
    id,
    name: id,
    version: "1.0.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "read", network: [] },
    commands: [],
    viewers: viewers.map((viewer, index) => ({
      id: `${id}.v${index}`,
      title: `${id} ${index}`,
      page: "ui/index.html",
      fileTypes: [],
      extensions: [],
      mimeTypes: [],
      mobile: true,
      ...viewer,
    })),
    ...extra,
  };
}

const types = fileTypeTable([
  {
    ...plugin("file-types", []),
    fileTypes: [
      { id: "text", title: "Text", extensions: [".log", ".txt"], mimeTypes: [], iconSvg: "<svg/>" },
    ],
  },
]);

const ids = (
  plugins: readonly PluginDto[],
  name: string,
  choices: Record<string, string> = {},
  input: "fine" | "coarse" = "fine",
) => viewersFor(plugins, { name, input, fileTypes: types, choices }).viewers.map((viewer) => viewer.id);

describe("viewerById", () => {
  it("finds the viewer of a tab, unless its plugin is off or its page does not fit the input", () => {
    const plugins = [plugin("text", [{}, { mobile: false }]), plugin("off", [{}], { status: "disabled" })];
    const found = (id: string, input: "fine" | "coarse") => viewerById(plugins, id, input)?.id;
    expect(found("text.v1", "fine")).toBe("text.v1");
    expect(found("text.v1", "coarse")).toBeUndefined();
    expect(found("text.v0", "coarse")).toBe("text.v0");
    expect(found("off.v0", "fine")).toBeUndefined();
  });
});

describe("viewersFor", () => {
  it("puts the most specific match first: extension, then MIME type, then file type", () => {
    const plugins = [
      plugin("by-type", [{ fileTypes: ["text"] }]),
      plugin("by-family", [{ mimeTypes: ["text/*"] }]),
      plugin("by-mime", [{ mimeTypes: ["text/plain"] }]),
      plugin("by-ext", [{ extensions: [".txt"] }]),
    ];
    expect(ids(plugins, "notes.txt")).toEqual(["by-ext.v0", "by-mime.v0", "by-family.v0", "by-type.v0"]);
    expect(ids(plugins, "README")).toEqual([]);
  });

  it("prefers a third-party plugin on a tie, then the plugin id", () => {
    const plugins = [
      plugin("b-builtin", [{ extensions: [".txt"] }]),
      plugin("a-builtin", [{ extensions: [".txt"] }]),
      plugin("z-installed", [{ extensions: [".txt"] }], { source: "installed" }),
    ];
    expect(ids(plugins, "a.TXT")).toEqual(["z-installed.v0", "a-builtin.v0", "b-builtin.v0"]);
  });

  it("puts the user's choice for the extension first while that viewer matches", () => {
    const plugins = [plugin("text", [{ extensions: [".txt"] }]), plugin("hex", [{ mimeTypes: ["text/*"] }])];
    const matches = viewersFor(plugins, {
      name: "a.txt",
      input: "fine",
      fileTypes: types,
      choices: { ".txt": "hex.v0" },
    });
    expect(matches.viewers.map((viewer) => viewer.id)).toEqual(["hex.v0", "text.v0"]);
    expect(matches).toMatchObject({ extension: ".txt", chosen: true });
    expect(ids(plugins, "a.txt", { ".txt": "gone.v0" })).toEqual(["text.v0", "hex.v0"]);
  });

  it("leaves out disabled plugins and, on touch input, pages without touch support", () => {
    const plugins = [
      plugin("off", [{ extensions: [".txt"] }], { status: "disabled" }),
      plugin("desk", [{ extensions: [".txt"], mobile: false }]),
      plugin("any", [{ extensions: [".txt"] }]),
    ];
    expect(ids(plugins, "a.txt")).toEqual(["any.v0", "desk.v0"]);
    expect(ids(plugins, "a.txt", {}, "coarse")).toEqual(["any.v0"]);
  });

  it("names the plugin, its version, its page and whether it may read files", () => {
    const [viewer] = viewersFor(
      [plugin("text", [{ extensions: [".txt"] }], { permissions: { fs: "none", network: [] } })],
      {
        name: "a.txt",
        input: "fine",
        fileTypes: types,
        choices: {},
      },
    ).viewers;
    expect(viewer).toEqual({
      id: "text.v0",
      title: "text 0",
      pluginId: "text",
      pluginVersion: "1.0.0",
      page: "ui/index.html",
      readsFiles: false,
      renditions: false,
      settings: false,
      takesFiles: false,
      tasks: false,
    });
  });
});
