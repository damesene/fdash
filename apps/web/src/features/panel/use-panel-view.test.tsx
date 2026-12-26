// @vitest-environment happy-dom
import type { EntryDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  createTab,
  DEFAULT_TAB_DEFAULTS,
  type ListingNarrowing,
  nameCollator,
} from "@fdash-app/web-core";
import { folderIn } from "@fdash-app/web-core/testing";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { answerListing, listingItems } from "../../test-support/listing.ts";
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
    readListing: async ({ known }, onItem) => {
      filters.push(undefined);
      const [start, part, ...rest] = listingItems(big, NAMES.map(entry));
      for (const item of [start, part]) if (item !== undefined) onItem(item);
      await whole;
      return answerListing(rest, known, onItem);
    },
    listDirectory: async ({ query }) => {
      filters.push(query.filter);
      const entries = NAMES.filter((name) => /folder/i.test(name)).map(entry);
      return { ok: true, value: { path: big, entries, complete: true } };
    },
  };
  return { client, filters, release: () => release() };
}

const names = (view: PanelView) => view.rows.map((row) => row.name);

describe("the view of a tab that lists nothing", () => {
  it("has no rows a command could act on and asks for no listing", async () => {
    const core = fakeCore();
    const { result } = renderHookWithApp(() => usePanelView(undefined, nameCollator("en")), core.client);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.rows).toEqual([]);
    expect(core.filters).toEqual([]);
  });
});

describe("the view of a folder that is loading", () => {
  it("counts what has arrived and shows rows only when all have", async () => {
    const core = fakeCore();
    const folder = folderIn(createTab("t", big, DEFAULT_TAB_DEFAULTS));
    const { result } = renderHookWithApp(() => usePanelView(folder, nameCollator("en")), core.client);
    await waitFor(() => expect(result.current.total).toBe(2));
    expect(result.current).toMatchObject({ status: "loading", rows: [] });
    core.release();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.total).toBe(4);
    expect(names(result.current)).toEqual(["..", "fm", "my-folder", "MyFolder", "notes.txt"]);
  });
});

describe("a narrowed panel view", () => {
  it("asks the core to filter while the whole listing has not arrived, then filters itself", async () => {
    const core = fakeCore();
    const folder = folderIn(createTab("t", big, DEFAULT_TAB_DEFAULTS));
    const { result } = renderHookWithApp(
      () => usePanelView(folder, nameCollator("en"), narrowing),
      core.client,
    );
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
    const folder = folderIn(store.getState().panels[0].tabs[0]);
    expect(folder.selection).toEqual(["MyFolder"]);
    expect(folder.cursor).toBe("MyFolder");
  });
});
