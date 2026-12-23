// @vitest-environment happy-dom
import type { PluginDto } from "@fdash-app/contracts";
import type { CoreClient, Row } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { DEFAULT_SETTINGS } from "../settings/use-settings.ts";
import { useViewers } from "./use-viewers.ts";

afterEach(cleanup);

const viewer = (id: string, source: PluginDto["source"]): PluginDto => ({
  id,
  name: id,
  version: "1.0.0",
  source,
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [],
  viewers: [
    {
      id: `${id}.text`,
      title: `${id} viewer`,
      page: "ui/index.html",
      fileTypes: [],
      extensions: [".log"],
      mimeTypes: [],
      mobile: true,
    },
  ],
});
const PLUGINS = [viewer("text-viewer", "builtin"), viewer("logs", "installed")];
const PATH = { rootId: "media", segments: ["app.log"] };
const row = { kind: "file", displayName: "app.log", path: PATH } as Row;
const FILE = { path: PATH, name: "app.log" };

function setup(
  defaultViewers: Record<string, string> = {},
  plugins: readonly PluginDto[] = PLUGINS,
  fileHints?: CoreClient["fileHints"],
) {
  const saveDefaultViewers = vi.fn();
  const download = vi.fn();
  const onShowing = vi.fn();
  const getSettings = async () => ({
    ok: true as const,
    value: { revision: 1, settings: { ...DEFAULT_SETTINGS, defaultViewers }, syncedAt: 0 },
  });
  const hook = renderHookWithApp(
    () =>
      useViewers({
        t: ((key: string) => key) as never,
        plugins,
        input: "fine",
        saveDefaultViewers,
        download,
        onShowing,
        setNotice: () => undefined,
      }),
    {
      getSettings,
      listPlugins: async () => ({ ok: true, value: { plugins: [...plugins], restartRequired: false } }),
      ...(fileHints === undefined ? {} : { fileHints }),
    },
  );
  return { hook, saveDefaultViewers, download, onShowing };
}

describe("useViewers", () => {
  it("opens the default viewer: a third-party one before a built-in one on a tie", async () => {
    const { hook } = setup();
    expect(hook.result.current.controls.count(row)).toBe(2);
    await act(async () => hook.result.current.controls.view(FILE));
    expect(hook.result.current.open).toMatchObject({ viewer: { id: "logs.text" }, count: 2 });
    expect(hook.result.current.controls.shown()).toEqual({ path: PATH, name: "app.log", count: 2 });
    act(() => hook.result.current.controls.close());
    expect(hook.result.current.open).toBeNull();
  });

  it("asks which viewer, opens the choice and remembers it for the extension", async () => {
    const { hook, saveDefaultViewers } = setup();
    await act(async () => hook.result.current.controls.chooseViewer(FILE));
    const question = hook.result.current.question;
    expect(question?.matches.viewers.map((option) => option.id)).toEqual(["logs.text", "text-viewer.text"]);
    const builtin = question?.matches.viewers[1];
    if (builtin === undefined) throw new Error("no second viewer");
    act(() => hook.result.current.choose(builtin, true));
    expect(hook.result.current.question).toBeNull();
    expect(hook.result.current.open?.viewer.id).toBe("text-viewer.text");
    expect(saveDefaultViewers).toHaveBeenCalledWith({ ".log": "text-viewer.text" }, "viewers.remembered");
  });

  it("follows the user's choice from the settings", async () => {
    const { hook } = setup({ ".log": "text-viewer.text" });
    await waitFor(async () => {
      await act(async () => hook.result.current.controls.view(FILE));
      expect(hook.result.current.open?.viewer.id).toBe("text-viewer.text");
    });
  });

  it("asks also about a file no viewer opens, and Download downloads it", async () => {
    const { hook, download } = setup();
    const movie = { rootId: "media", segments: ["film.mkv"] };
    await act(async () => hook.result.current.controls.chooseViewer({ path: movie, name: "film.mkv" }));
    expect(hook.result.current.question).toMatchObject({ name: "film.mkv", matches: { viewers: [] } });
    act(() => hook.result.current.download());
    expect(download).toHaveBeenCalledWith(movie);
    expect(hook.result.current.question).toBeNull();
    expect(hook.result.current.open).toBeNull();
  });

  it("follows the file the page shows now: the name, the shown file and the cursor, not the page", async () => {
    const { hook, onShowing } = setup();
    await act(async () => hook.result.current.controls.view(FILE));
    const other = { rootId: "media", segments: ["other.log"] };
    act(() => hook.result.current.showing(other));
    expect(hook.result.current.open).toMatchObject({
      path: PATH,
      name: "app.log",
      showing: { path: other, name: "other.log" },
    });
    expect(hook.result.current.controls.shown()).toEqual({ path: other, name: "other.log", count: 2 });
    expect(onShowing).toHaveBeenCalledWith(other);
  });

  it("opens a file by the type its content tells, found by the probe, when its name says another", async () => {
    const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24z"/></svg>';
    const typesPlugin: PluginDto = {
      ...viewer("file-types", "builtin"),
      viewers: [],
      fileTypes: [
        {
          id: "text",
          title: "Text",
          extensions: [".log"],
          mimeTypes: [],
          iconSvg: ICON,
          content: [{ priority: 10, text: true }],
        },
        {
          id: "image",
          title: "Image",
          extensions: [".png"],
          mimeTypes: [],
          iconSvg: ICON,
          content: [{ priority: 50, magic: [{ offset: 0, hex: "89504e47" }] }],
        },
      ],
    };
    const imageViewer: PluginDto = {
      ...viewer("images", "builtin"),
      viewers: [
        {
          id: "images.view",
          title: "Images",
          page: "i.html",
          fileTypes: ["image"],
          extensions: [".png"],
          mimeTypes: [],
          mobile: true,
        },
      ],
    };
    const asked: unknown[] = [];
    const { hook } = setup({}, [typesPlugin, imageViewer, ...PLUGINS], async (body) => {
      asked.push(body);
      return { ok: true, value: { items: [{ contentType: "image" }] } };
    });
    const file = {
      path: { rootId: "media", segments: ["photo.log"] },
      name: "photo.log",
      size: 10,
      mtimeMs: 5,
    };
    const probedRow = { ...row, displayName: "photo.log", path: file.path, size: 10, mtimeMs: 5 } as Row;
    // Until the plugins are known (they decide the rules), answers are not kept: try until they are.
    await waitFor(async () => {
      await act(async () => hook.result.current.controls.view(file));
      expect(hook.result.current.open?.viewer.id).toBe("images.view");
      // Known now: counting the row's viewers uses the probed type.
      expect(hook.result.current.controls.count(probedRow)).toBe(1);
    });
    expect(asked[0]).toEqual({ body: { items: [{ path: file.path, probe: true, anyType: true }], edge: 1 } });
  });
});
