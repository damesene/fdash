// @vitest-environment happy-dom
import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import { activeTab, DEFAULT_TAB_DEFAULTS, folderOf } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import i18next from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { WorkspaceStore } from "../workspace/workspace-store.ts";
import { usePanelHandlers } from "./use-panel-handlers.ts";

afterEach(cleanup);

const docs = { rootId: "media", segments: ["docs"] };
const other = { rootId: "media", segments: ["other"] };

/** The handlers over a left panel that is full and whose active tab, on `docs`, is locked. */
function setup() {
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: docs });
  for (let count = 1; count < MAX_TABS_PER_PANEL; count += 1)
    store.dispatch({
      type: "openTab",
      panel: 0,
      id: `x${count}`,
      location: null,
      defaults: DEFAULT_TAB_DEFAULTS,
      background: true,
    });
  store.dispatch({ type: "setLocked", tabId: activeTab(store.getState()).id, locked: true });
  const noteTabMove = vi.fn();
  const { result } = renderHookWithApp(
    () =>
      usePanelHandlers({
        t: i18next.t,
        store,
        run: () => undefined,
        focusList: () => undefined,
        setMessage: () => undefined,
        noteTabMove,
        menus: { openTabMenu: () => undefined, openPathMenu: () => undefined },
      }),
    {
      stat: async () => ({
        ok: true,
        value: { path: other, displayName: "other", kind: "directory", mtimeMs: 0, isHidden: false },
      }),
    },
  );
  const expectTold = () => {
    expect(noteTabMove).toHaveBeenCalledExactlyOnceWith({ kind: "full", panel: 0 });
    expect(folderOf(activeTab(store.getState()))).toEqual(docs);
  };
  return { panels: result.current, noteTabMove, expectTold };
}

describe("a locked tab in a full panel says that a folder found no place", () => {
  it("from a breadcrumb", () => {
    const { panels, expectTold } = setup();
    act(() => panels.handlers(0).onNavigate(other));
    expectTold();
  });

  it("from a typed path", async () => {
    const { panels, noteTabMove, expectTold } = setup();
    act(() => panels.handlers(0).onSubmitPath("/media/other"));
    await waitFor(() => expect(noteTabMove).toHaveBeenCalled());
    expectTold();
  });

  it("from a root or a place a module offers", () => {
    const { panels, expectTold } = setup();
    act(() => void panels.openFolder(other));
    expectTold();
  });
});
