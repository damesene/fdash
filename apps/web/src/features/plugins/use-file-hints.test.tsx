// @vitest-environment happy-dom
import type { FileHintDto, PluginDto, RouteBody, routes } from "@fdash-app/contracts";
import type { FileListRow } from "@fdash-app/ui-kit";
import type { CoreClient, Row } from "@fdash-app/web-core";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useFileHints } from "./use-file-hints.ts";

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24z"/></svg>';
const HASH = "1QcSHQRnh493V4dIh4eXh1h4kJUI";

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
    fileHints: async (body) => {
      asked.push(body);
      await gate;
      return { ok: true, value: { items: answer(body) } };
    },
    renditionUrl: (token) => `/rendition?token=${token}`,
  };
  return { fake, asked, release: () => release() };
}

afterEach(cleanup);

describe("useFileHints (ADR-0034)", () => {
  it("asks for the visible block, shows the neutral icon until the probe answers, then the type and thumbnail", async () => {
    const rows = [row("clip.ts"), row("a.jpg"), row("b.txt")];
    const core = client(() => [
      { contentType: "text" },
      {
        rendition: {
          state: "available",
          token: "t1",
          edge: 128,
          placeholder: { format: "thumbhash", value: HASH },
        },
      },
    ]);
    const hook = renderHookWithApp(() => useFileHints(rows, [0], true), core.fake);
    await waitFor(() => expect(core.asked).toHaveLength(1));
    expect(core.asked[0]).toEqual({
      edge: 128,
      items: [
        { path: rows[0]?.path, probe: true, rendition: true },
        { path: rows[1]?.path, probe: false, rendition: true },
      ],
    });
    const cells = [cell("clip.ts"), cell("a.jpg"), cell("b.txt")];
    // Pending: the neutral icon, never a guess.
    expect(hook.result.current(cells)[0]).not.toHaveProperty("iconSvg");
    core.release();
    await waitFor(() => expect(hook.result.current(cells)[1]?.thumbnail?.src).toBe("/rendition?token=t1"));
    const shown = hook.result.current(cells);
    expect(shown[0]?.iconSvg).toBe(`${ICON} `);
    expect(shown[1]?.thumbnail?.placeholder).toMatch(/^data:image\/png;base64,/);
    expect(shown[2]).toBe(cells[2]);
  });

  it("gives no thumbnail for a failed rendition or none", async () => {
    const rows = [row("a.jpg")];
    const core = client(() => [{ rendition: { state: "failed", edge: 128 } }]);
    core.release();
    const hook = renderHookWithApp(() => useFileHints(rows, [0], true), core.fake);
    await waitFor(() => expect(core.asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(hook.result.current([cell("a.jpg")])[0]?.thumbnail).toBeUndefined();
  });

  it("asks for no renditions with thumbnails off", async () => {
    const core = client(() => []);
    core.release();
    renderHookWithApp(() => useFileHints([row("a.jpg"), row("clip.ts")], [0], false), core.fake);
    await waitFor(() => expect(core.asked).toHaveLength(1));
    expect(
      core.asked[0]?.items.map((item) => [(item.path as { segments: string[] }).segments[0], item.rendition]),
    ).toEqual([["clip.ts", false]]);
  });
});
