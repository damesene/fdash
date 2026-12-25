// @vitest-environment happy-dom
import type { EntryDto } from "@fdash-app/contracts";
import { activeTab, type CoreClient, leaveViewer, nameCollator, openViewer } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useWorkspace, WorkspaceStore } from "../workspace/workspace-store.ts";
import { listingsQueryKey, usePanelViews } from "./use-panel-view.ts";

afterEach(cleanup);

const docs = { rootId: "media", segments: ["docs"] };
const entry = (name: string): EntryDto => ({
  path: { ...docs, segments: [...docs.segments, name] },
  displayName: name,
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: false,
});

/** The left panel lists `docs`, whose files and requests the test sees. */
async function shownFolder() {
  const disk = { names: ["a.txt"], listings: 0 };
  const client: Partial<CoreClient> = {
    listRoots: async () => ({ ok: true, value: { roots: [] } }),
    listDirectory: async () => {
      disk.listings += 1;
      return { ok: true, value: { path: docs, entries: disk.names.map(entry), complete: true } };
    },
  };
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: docs });
  const list = activeTab(store.getState()).id;
  const collator = nameCollator("en");
  const { result, queryClient } = renderHookWithApp(
    () => usePanelViews(useWorkspace(store), collator),
    client,
  );
  const names = (rows: PanelRows) => rows?.map((row) => row.name);
  await waitFor(() => expect(names(result.current.views[0].rows)).toEqual(["..", "a.txt"]));
  const context = () => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
    noteTabMove: () => undefined,
  });
  return {
    disk,
    result,
    queryClient,
    names,
    list,
    view: () =>
      act(() => openViewer(context(), { viewerId: "text", path: entry("a.txt").path, opener: list })),
    close: () =>
      act(() => leaveViewer({ ...context(), tabDefaults: store.tabDefaults, homeFolder: null }, "close")),
  };
}

type PanelRows = ReturnType<ReturnType<typeof usePanelViews>["rowsOfTab"]>;

describe("the list a viewer was opened from", () => {
  it("is there again without a request when the viewer is closed", async () => {
    const it = await shownFolder();
    const before = it.disk.listings;
    it.view();
    // The viewer's tab lists nothing: commands on files have nothing to act on.
    expect(it.result.current.views[0].rows).toEqual([]);
    it.close();
    expect(it.result.current.views[0].status).toBe("ready");
    expect(it.names(it.result.current.views[0].rows)).toEqual(["..", "a.txt"]);
    await waitFor(() => expect(it.queryClient.isFetching()).toBe(0));
    expect(it.disk.listings).toBe(before);
  });

  it("follows what happens in its folder meanwhile", async () => {
    const it = await shownFolder();
    it.view();
    it.disk.names = ["a.txt", "b.txt"];
    await act(() => it.queryClient.invalidateQueries({ queryKey: listingsQueryKey }));
    await waitFor(() =>
      expect(it.names(it.result.current.rowsOfTab(it.list))).toEqual(["..", "a.txt", "b.txt"]),
    );
  });
});
