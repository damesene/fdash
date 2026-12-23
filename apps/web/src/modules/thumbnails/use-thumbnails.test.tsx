// @vitest-environment happy-dom
import type { FileHintDto, PluginDto, RouteBody, routes } from "@fdash-app/contracts";
import type { CoreClient, Row } from "@fdash-app/web-core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useThumbnails } from "./use-thumbnails.ts";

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

/** Draws a decoration as the list would, around a stand-in icon. */
function drawn(leading: ((icon: ReactNode, className: string | undefined) => ReactNode) | undefined) {
  render(<div>{leading?.(<span role="img" aria-label="Icon" />, "size-4")}</div>);
}

describe("useThumbnails (ADR-0034)", () => {
  it("asks for the visible block's covered and probed files, then draws the rendition with its placeholder", async () => {
    const rows = [row("clip.ts"), row("a.jpg"), row("b.txt")];
    const core = client(() => [
      { contentType: "text", rendition: { state: "none" } },
      {
        rendition: {
          state: "available",
          token: "t1",
          edge: 128,
          placeholder: { format: "thumbhash", value: HASH },
        },
      },
    ]);
    const hook = renderHookWithApp(
      () => useThumbnails(core.fake as CoreClient, { rows, blocks: [0], setting: () => true }),
      core.fake,
    );
    await waitFor(() => expect(core.asked).toHaveLength(1));
    expect(core.asked[0]).toEqual({
      edge: 128,
      items: [
        { path: rows[0]?.path, probe: true, rendition: true },
        { path: rows[1]?.path, probe: false, rendition: true },
      ],
    });
    expect(hook.result.current).toBeUndefined();
    core.release();
    await waitFor(() => expect(hook.result.current).toBeDefined());
    expect(hook.result.current?.(0)).toBeUndefined();
    expect(hook.result.current?.(2)).toBeUndefined();
    drawn(hook.result.current?.(1));
    const images = screen.getAllByRole("presentation", { hidden: true });
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      expect.stringMatching(/^data:image\/png;base64,/),
      "/rendition?token=t1",
    ]);
  });

  it("draws nothing for a failed rendition", async () => {
    const core = client(() => [{ rendition: { state: "failed", edge: 128 } }]);
    core.release();
    const hook = renderHookWithApp(
      () =>
        useThumbnails(core.fake as CoreClient, { rows: [row("a.jpg")], blocks: [0], setting: () => true }),
      core.fake,
    );
    await waitFor(() => expect(core.asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(hook.result.current).toBeUndefined();
  });

  it("asks nothing with the device setting off", async () => {
    const core = client(() => []);
    core.release();
    const hook = renderHookWithApp(
      () =>
        useThumbnails(core.fake as CoreClient, {
          rows: [row("a.jpg"), row("clip.ts")],
          blocks: [0],
          setting: () => false,
        }),
      core.fake,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(core.asked).toEqual([]);
    expect(hook.result.current).toBeUndefined();
  });
});
