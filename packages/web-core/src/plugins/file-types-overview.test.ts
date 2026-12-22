import type { PluginDto, PluginViewerDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { fileTypesOverview } from "./file-types-overview.ts";

function plugin(id: string, extra: Partial<PluginDto> = {}): PluginDto {
  return {
    id,
    name: `${id} plugin`,
    version: "1.0.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "read", network: [] },
    commands: [],
    ...extra,
  };
}

const viewer = (id: string, title: string, extra: Partial<PluginViewerDto>): PluginViewerDto => ({
  id,
  title,
  page: "ui/index.html",
  fileTypes: [],
  extensions: [],
  mimeTypes: [],
  mobile: true,
  ...extra,
});

const PLUGINS: readonly PluginDto[] = [
  plugin("file-types", {
    fileTypes: [
      {
        id: "text",
        title: "Text",
        extensions: [".txt", ".log"],
        mimeTypes: ["text/plain"],
        iconSvg: "<svg/>",
      },
      { id: "archive", title: "Archive", extensions: [".zip"], mimeTypes: [], iconSvg: "<svg/>" },
    ],
  }),
  plugin("text-viewer", { viewers: [viewer("text-viewer.text", "Text viewer", { fileTypes: ["text"] })] }),
  plugin("logs", {
    source: "installed",
    viewers: [viewer("logs.view", "Log viewer", { extensions: [".log"], mobile: false })],
  }),
  plugin("off", {
    status: "disabled",
    fileTypes: [{ id: "off.type", title: "Off", extensions: [".off"], mimeTypes: [], iconSvg: "<svg/>" }],
  }),
];

describe("fileTypesOverview", () => {
  it("lists the enabled plugins' types by title with their plugin and the viewers, defaults per extension", () => {
    const overview = fileTypesOverview(PLUGINS, { input: "fine", choices: {} });
    expect(overview.map((type) => type.title)).toEqual(["Archive", "Text"]);
    const [archive, text] = overview;
    expect(archive).toMatchObject({ extensions: [".zip"], pluginName: "file-types plugin", viewers: [] });
    expect(text).toMatchObject({
      id: "text",
      extensions: [".txt", ".log"],
      mimeTypes: ["text/plain"],
      pluginName: "file-types plugin",
      builtin: true,
      viewers: [
        { id: "text-viewer.text", title: "Text viewer", defaultFor: [".txt"] },
        { id: "logs.view", title: "Log viewer", defaultFor: [".log"] },
      ],
    });
  });

  it("follows the user's Always use choice and this device's input, as opening a file does", () => {
    const chosen = fileTypesOverview(PLUGINS, { input: "fine", choices: { ".log": "text-viewer.text" } });
    expect(chosen.find((type) => type.id === "text")?.viewers).toEqual([
      { id: "text-viewer.text", title: "Text viewer", defaultFor: [".txt", ".log"] },
      { id: "logs.view", title: "Log viewer", defaultFor: [] },
    ]);
    const phone = fileTypesOverview(PLUGINS, { input: "coarse", choices: {} });
    expect(phone.find((type) => type.id === "text")?.viewers).toEqual([
      { id: "text-viewer.text", title: "Text viewer", defaultFor: [".txt", ".log"] },
    ]);
  });
});
