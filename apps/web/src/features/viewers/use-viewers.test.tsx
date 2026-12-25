// @vitest-environment happy-dom
import type { PluginDto } from "@fdash-app/contracts";
import { activeTab, type CoreClient, type InputMode, viewerData } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { DEFAULT_SETTINGS } from "../settings/use-settings.ts";
import { WorkspaceStore } from "../workspace/workspace-store.ts";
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
const FILE = { path: PATH, name: "app.log" };

function setup(
  defaultViewers: Record<string, string> = {},
  plugins: readonly PluginDto[] = PLUGINS,
  fileHints?: CoreClient["fileHints"],
) {
  const saveDefaultViewers = vi.fn();
  const download = vi.fn();
  const store = new WorkspaceStore();
  const opened = vi.fn();
  const getSettings = async () => ({
    ok: true as const,
    value: { revision: 1, settings: { ...DEFAULT_SETTINGS, defaultViewers }, syncedAt: 0 },
  });
  let input: InputMode = "fine";
  const hook = renderHookWithApp(
    () =>
      useViewers({
        t: ((key: string) => key) as never,
        plugins,
        input,
        saveDefaultViewers,
        download,
        store,
        openContext: () => ({
          workspace: store.getState(),
          dispatch: store.dispatch,
          newTabId: store.newTabId,
          noteTabMove: () => undefined,
          layout: "dual",
        }),
        viewerWindow: { control: undefined, opened },
      }),
    {
      getSettings,
      listPlugins: async () => ({ ok: true, value: { plugins: [...plugins], restartRequired: false } }),
      ...(fileHints === undefined ? {} : { fileHints }),
    },
  );
  /** The viewer's tab that is active. */
  const shown = () => viewerData(activeTab(store.getState()));
  const turnTo = (next: InputMode) => {
    input = next;
    hook.rerender();
  };
  return { hook, store, opened, shown, saveDefaultViewers, download, turnTo };
}

describe("useViewers", () => {
  it("opens the default viewer: a third-party one before a built-in one on a tie", async () => {
    const { hook, store, opened, shown } = setup();
    const from = activeTab(store.getState()).id;
    expect(hook.result.current.controls.count(FILE)).toBe(2);
    expect(hook.result.current.controls.hasOther(FILE, "logs.text")).toBe(true);
    await act(async () => hook.result.current.controls.view(FILE));
    expect(shown()).toEqual({ viewerId: "logs.text", path: PATH, opener: from, state: null });
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("keeps a viewer for the mouse open when the input turns to touch, and offers it no more", () => {
    const logs = viewer("logs", "installed");
    const plugins = [{ ...logs, viewers: logs.viewers?.map((each) => ({ ...each, mobile: false })) }];
    const atDesk = setup({}, plugins);
    atDesk.turnTo("coarse");
    expect(atDesk.hook.result.current.viewerOf("logs.text")?.id).toBe("logs.text");
    expect(atDesk.hook.result.current.controls.count(FILE)).toBe(0);
  });

  it("asks which viewer, opens the choice and remembers it for the extension", async () => {
    const { hook, shown, saveDefaultViewers } = setup();
    await act(async () => hook.result.current.controls.chooseViewer(FILE));
    const question = hook.result.current.question;
    expect(question?.matches.viewers.map((option) => option.id)).toEqual(["logs.text", "text-viewer.text"]);
    const builtin = question?.matches.viewers[1];
    if (builtin === undefined) throw new Error("no second viewer");
    act(() => hook.result.current.choose(builtin, true));
    expect(hook.result.current.question).toBeNull();
    expect(shown()?.viewerId).toBe("text-viewer.text");
    expect(saveDefaultViewers).toHaveBeenCalledWith({ ".log": "text-viewer.text" }, "viewers.remembered");
  });

  it("follows the user's choice from the settings", async () => {
    const { hook, shown } = setup({ ".log": "text-viewer.text" });
    await waitFor(async () => {
      await act(async () => hook.result.current.controls.view(FILE));
      expect(shown()?.viewerId).toBe("text-viewer.text");
    });
  });

  it("asks also about a file no viewer opens, and Download downloads it", async () => {
    const { hook, shown, download } = setup();
    const movie = { rootId: "media", segments: ["film.mkv"] };
    await act(async () => hook.result.current.controls.chooseViewer({ path: movie, name: "film.mkv" }));
    expect(hook.result.current.question).toMatchObject({ name: "film.mkv", matches: { viewers: [] } });
    act(() => hook.result.current.download());
    expect(download).toHaveBeenCalledWith(movie);
    expect(hook.result.current.question).toBeNull();
    expect(shown()).toBeUndefined();
  });

  it("replaces the viewer in the tab that asked for another one", async () => {
    const { hook, store, shown } = setup();
    await act(async () => hook.result.current.controls.view(FILE));
    const tabId = activeTab(store.getState()).id;
    await act(async () => hook.result.current.controls.chooseViewer(FILE, tabId));
    const builtin = hook.result.current.question?.matches.viewers[1];
    if (builtin === undefined) throw new Error("no second viewer");
    act(() => hook.result.current.choose(builtin, false));
    expect(activeTab(store.getState()).id).toBe(tabId);
    expect(shown()?.viewerId).toBe("text-viewer.text");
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
    const { hook, shown } = setup({}, [typesPlugin, imageViewer, ...PLUGINS], async (body) => {
      asked.push(body);
      return { ok: true, value: { items: [{ contentType: "image" }] } };
    });
    const file = {
      path: { rootId: "media", segments: ["photo.log"] },
      name: "photo.log",
      size: 10,
      mtimeMs: 5,
    };
    // Until the plugins are known (they decide the rules), answers are not kept: try until they are.
    await waitFor(async () => {
      await act(async () => hook.result.current.controls.view(file));
      expect(shown()?.viewerId).toBe("images.view");
      // Known now: counting the row's viewers uses the probed type.
      expect(hook.result.current.controls.count(file)).toBe(1);
    });
    expect(asked[0]).toEqual({ body: { items: [{ path: file.path, probe: true, anyType: true }], edge: 1 } });
  });
});
