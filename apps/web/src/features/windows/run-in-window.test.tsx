// @vitest-environment happy-dom
import type { DetachedTab, PluginDto } from "@fdash-app/contracts";
import { type CoreClient, tabFromWindow, type ViewerOption } from "@fdash-app/web-core";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { type TabPagesDeps, useTabPages } from "../viewers/use-tab-pages.ts";
import { WorkspaceStore } from "../workspace/workspace-store.ts";
import { runInWindow } from "./run-in-window.ts";

afterEach(cleanup);

const FILE = { rootId: "media", segments: ["notes.txt"] };
const TABS: Readonly<Record<string, DetachedTab>> = {
  "a viewer": {
    kind: "viewer",
    dataVersion: 2,
    data: { viewerId: "board.show", path: FILE, opener: null, state: null },
  },
  "a page": {
    kind: "page",
    dataVersion: 1,
    data: { pageId: "board.page", title: "Board", folder: FILE, state: null, opener: null },
  },
};
const OPTION = {
  id: "board.page",
  title: "Board",
  pluginId: "board",
  pluginVersion: "1.0.0",
  page: "p.html",
};
const PLUGIN = {
  id: "board",
  pages: [{ id: "board.page", title: "Board" }],
  commands: [{ id: "board.open", page: "board.page" }, { id: "board.sort" }],
} as unknown as PluginDto;
const REFUSAL = { code: "UNSUPPORTED", message: "Attach the tab back" } as const;

/** The calls of the page in a window with this one tab. */
function callsOf(tab: DetachedTab) {
  const kind = tabFromWindow(tab);
  if (kind === undefined) throw new Error("The tab is not readable");
  const store = WorkspaceStore.withTab(kind);
  const noPanels = vi.fn(() => REFUSAL);
  const invoke = vi.fn();
  const option = OPTION as unknown as ViewerOption;
  const deps = {
    store,
    workspace: store.getState(),
    shown: [],
    keymap: { bound: [], chordsOf: () => [] },
    viewers: { viewerOf: () => option, pageOf: () => option },
    commandOn: () => undefined,
    runOnTab: () => undefined,
    shell: {
      noPanels,
      runOnFile: runInWindow({ plugins: [PLUGIN], noPanels, invoke }),
      isAttended: () => true,
      openFolder: () => true,
      rowsOfTab: () => undefined,
      startTask: vi.fn(),
      jobs: [],
    },
    onNotice: () => undefined,
  } as unknown as TabPagesDeps;
  const client: Partial<CoreClient> = { pluginAssetUrl: () => "about:blank" };
  const { result } = renderHookWithApp(() => useTabPages(deps), client);
  const calls = result.current[0]?.host.calls;
  if (calls === undefined) throw new Error("The tab has no page");
  return { calls, noPanels, invoke };
}

describe.each(Object.entries(TABS))("%s in a window of its own", (_name, tab) => {
  it("is refused what needs the panels, and the user is told", async () => {
    const { calls, noPanels, invoke } = callsOf(tab);
    const refused = { ok: false, error: REFUSAL };
    expect(await calls.openPath(FILE)).toEqual(refused);
    expect(await calls.invokeCommand("board.open")).toEqual(refused);
    expect(noPanels).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("runs any other command", async () => {
    const { calls, noPanels, invoke } = callsOf(tab);
    expect(await calls.invokeCommand("board.sort")).toEqual({ ok: true, value: null });
    expect(invoke).toHaveBeenCalledOnce();
    expect(noPanels).not.toHaveBeenCalled();
  });
});
