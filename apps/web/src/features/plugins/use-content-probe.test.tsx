// @vitest-environment happy-dom
import type { FileHintDto, PluginDto, RouteBody, routes } from "@fdash-app/contracts";
import type { FileListRow } from "@fdash-app/ui-kit";
import type { CoreClient, Row } from "@fdash-app/web-core";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useContentProbe } from "./use-content-probe.ts";

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24z"/></svg>';

const plugins: PluginDto[] = [
  {
    id: "file-types",
    name: "File types",
    version: "1.1.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "none", network: [] },
    commands: [],
    fileTypes: [
      {
        id: "video",
        title: "Video",
        extensions: [".ts"],
        mimeTypes: [],
        iconSvg: ICON,
        content: [{ priority: 60, magic: [{ offset: 0, hex: "47" }] }],
      },
      {
        id: "text",
        title: "Text",
        extensions: [".ts", ".txt"],
        mimeTypes: [],
        iconSvg: `${ICON} `,
        content: [{ priority: 10, text: true }],
      },
    ],
  },
  {
    id: "renditions",
    name: "Renditions",
    version: "1.0.0",
    source: "builtin",
    status: "enabled",
    permissions: { fs: "read", network: [] },
    commands: [],
    renditions: [{ id: "image", fileTypes: [], extensions: [".jpg"] }],
  },
];

const row = (name: string): Row =>
  ({
    name,
    displayName: name,
    kind: "file",
    size: 1,
    mtimeMs: 0,
    path: { rootId: "work", segments: [name] },
  }) as Row;
const cell = (name: string): FileListRow => ({
  id: name,
  name,
  ext: "",
  size: "",
  modified: "",
  kind: "file",
  icon: "file",
  iconSvg: "<svg/>",
  selected: false,
  hidden: false,
});

function client(answer: (body: RouteBody<typeof routes.fileHints>) => FileHintDto[]) {
  const asked: RouteBody<typeof routes.fileHints>[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake: Partial<CoreClient> = {
    listPlugins: async () => ({ ok: true, value: { plugins, restartRequired: false } }),
    fileHints: async ({ body }) => {
      asked.push(body);
      await gate;
      return { ok: true, value: { items: answer(body) } };
    },
    renditionUrl: (token) => `/rendition?token=${token}`,
  };
  return { fake, asked, release: () => release() };
}

afterEach(cleanup);

describe("useContentProbe (ADR-0034)", () => {
  it("asks for the visible block's files whose type waits, shows the neutral icon until the answer, then the type", async () => {
    const rows = [row("clip.ts"), row("a.jpg"), row("README")];
    const core = client(() => [{ contentType: "text" }, { contentType: null }]);
    const hook = renderHookWithApp(() => useContentProbe(rows, [0]), core.fake);
    await waitFor(() => expect(core.asked).toHaveLength(1));
    // No rendition is asked: thumbnails are a module of their own.
    expect(core.asked[0]).toEqual({
      edge: 1,
      items: [
        { path: rows[0]?.path, probe: true },
        { path: rows[2]?.path, probe: true },
      ],
    });
    const cells = [cell("clip.ts"), cell("a.jpg"), cell("README")];
    const drawn = () => cells.map(hook.result.current);
    // Pending: the neutral icon, never a guess.
    expect(drawn()[0]).not.toHaveProperty("iconSvg");
    core.release();
    await waitFor(() => expect(drawn()[0]?.iconSvg).toBe(`${ICON} `));
    const shown = drawn();
    // Not probed: untouched; probed without a match: the type by name (none for README here).
    expect(shown[1]).toBe(cells[1]);
    expect(shown[2]).not.toHaveProperty("iconSvg");
  });

  it("asks nothing for rows whose extension tells their type", async () => {
    const core = client(() => []);
    core.release();
    const hook = renderHookWithApp(() => useContentProbe([row("a.jpg"), row("b.txt")], [0]), core.fake);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(core.asked).toEqual([]);
    const cells = [cell("a.jpg"), cell("b.txt")];
    expect(cells.map(hook.result.current)[0]).toBe(cells[0]);
    expect(cells.map(hook.result.current)[1]).toBe(cells[1]);
  });
});
