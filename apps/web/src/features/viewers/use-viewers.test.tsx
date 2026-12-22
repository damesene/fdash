// @vitest-environment happy-dom
import type { PluginDto } from "@fdash-app/contracts";
import type { Row } from "@fdash-app/web-core";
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

function setup(defaultViewers: Record<string, string> = {}) {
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
        plugins: PLUGINS,
        pointer: "fine",
        saveDefaultViewers,
        download,
        onShowing,
        setNotice: () => undefined,
      }),
    { getSettings },
  );
  return { hook, saveDefaultViewers, download, onShowing };
}

describe("useViewers", () => {
  it("opens the default viewer: a third-party one before a built-in one on a tie", () => {
    const { hook } = setup();
    expect(hook.result.current.controls.count(row)).toBe(2);
    act(() => hook.result.current.controls.view(PATH, "app.log"));
    expect(hook.result.current.open).toMatchObject({ viewer: { id: "logs.text" }, count: 2 });
    expect(hook.result.current.controls.shown()).toEqual({ path: PATH, name: "app.log", count: 2 });
    act(() => hook.result.current.controls.close());
    expect(hook.result.current.open).toBeNull();
  });

  it("asks which viewer, opens the choice and remembers it for the extension", () => {
    const { hook, saveDefaultViewers } = setup();
    act(() => hook.result.current.controls.chooseViewer(PATH, "app.log"));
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
    await waitFor(() => {
      act(() => hook.result.current.controls.view(PATH, "app.log"));
      expect(hook.result.current.open?.viewer.id).toBe("text-viewer.text");
    });
  });

  it("asks also about a file no viewer opens, and Download downloads it", () => {
    const { hook, download } = setup();
    const movie = { rootId: "media", segments: ["film.mkv"] };
    act(() => hook.result.current.controls.chooseViewer(movie, "film.mkv"));
    expect(hook.result.current.question).toMatchObject({ name: "film.mkv", matches: { viewers: [] } });
    act(() => hook.result.current.download());
    expect(download).toHaveBeenCalledWith(movie);
    expect(hook.result.current.question).toBeNull();
    expect(hook.result.current.open).toBeNull();
  });

  it("follows the file the page shows now: the name, the shown file and the cursor, not the page", () => {
    const { hook, onShowing } = setup();
    act(() => hook.result.current.controls.view(PATH, "app.log"));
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
});
