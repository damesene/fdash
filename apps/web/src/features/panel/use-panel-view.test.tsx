// @vitest-environment happy-dom
import type { EntryDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  createTab,
  DEFAULT_TAB_DEFAULTS,
  type ListingNarrowing,
  nameCollator,
} from "@fdash-app/web-core";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { WorkspaceStore } from "../workspace/workspace-store.ts";
import { useNarrowedSelection } from "./use-narrowed-selection.ts";
import { type PanelView, usePanelView } from "./use-panel-view.ts";

afterEach(cleanup);

const big = { rootId: "media", segments: ["big"] };
const entry = (name: string): EntryDto => ({
  path: { ...big, segments: [...big.segments, name] },
  displayName: name,
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: false,
});
const NAMES = ["MyFolder", "my-folder", "notes.txt", "fm"];
const narrowing: ListingNarrowing = {
  keeps: (row) => row.displayName.toLowerCase().includes("folder"),
  serverFilter: "folder",
};

/** A core whose unfiltered listing can be held back (a big folder still loading). */
function fakeCore() {
  const filters: (string | undefined)[] = [];
  let release: () => void = () => undefined;
  const whole = new Promise<void>((resolve) => {
    release = resolve;
  });
  const client: Partial<CoreClient> = {
    listRoots: async () => ({ ok: true, value: { roots: [] } }),
    listDirectory: async (_path, options) => {
      filters.push(options?.filter);
      if (options?.filter === undefined) await whole;
      const names = options?.filter === undefined ? NAMES : NAMES.filter((name) => /folder/i.test(name));
      return { ok: true, value: { path: big, entries: names.map(entry), complete: true } };
    },
  };
  return { client, filters, release: () => release() };
}

const names = (view: PanelView) => view.rows.map((row) => row.name);

describe("a narrowed panel view", () => {
  it("asks the core to filter while the whole listing has not arrived, then filters itself", async () => {
    const core = fakeCore();
    const tab = { ...createTab("t", big, DEFAULT_TAB_DEFAULTS) };
    const { result } = renderHookWithApp(() => usePanelView(tab, nameCollator("en"), narrowing), core.client);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(core.filters).toEqual([undefined, "folder"]);
    expect(names(result.current)).toEqual(["..", "my-folder", "MyFolder"]);
    expect(result.current.narrowed).toEqual({ of: null });
    core.release();
    await waitFor(() => expect(result.current.narrowed).toEqual({ of: 4 }));
    expect(names(result.current)).toEqual(["..", "my-folder", "MyFolder"]);
  });

  it("unmarks what the narrowing hides and moves the cursor of the active panel", () => {
    const store = new WorkspaceStore();
    store.dispatch({ type: "navigate", location: big });
    store.dispatch({ type: "select", names: ["MyFolder", "notes.txt"], mode: "replace" });
    store.dispatch({ type: "setCursor", name: "notes.txt" });
    const shown: PanelView = {
      status: "ready",
      error: undefined,
      rows: [],
      total: 4,
      fetching: false,
      narrowed: { of: 4 },
    };
    const rows = (list: readonly string[]) =>
      list.map(entry).map((dto) => ({
        name: dto.displayName,
        displayName: dto.displayName,
        kind: dto.kind,
        mtimeMs: 0,
        isHidden: false,
        path: dto.path,
        readOnly: false,
      }));
    const views = [
      { ...shown, rows: rows(["MyFolder", "my-folder"]) },
      { ...shown, narrowed: null },
    ] as const;
    renderHook(() => useNarrowedSelection(store, views));
    const tab = store.getState().panels[0].tabs[0];
    expect(tab?.selection).toEqual(["MyFolder"]);
    expect(tab?.cursor).toBe("MyFolder");
  });
});
