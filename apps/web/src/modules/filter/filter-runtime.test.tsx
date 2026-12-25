// @vitest-environment happy-dom

import { activeTab, type InputMode, type PanelIndex, type Row, withParentRow } from "@fdash-app/web-core";
import { addKindWithoutListing, folderIn, tabWithoutListing } from "@fdash-app/web-core/testing";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RunExtra } from "../../features/shell/use-shell-context.ts";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { FilterRuntime } from "./filter-runtime.ts";

afterEach(cleanup);

const docs = { rootId: "media", segments: ["docs"] };

/** The parent row, then a file per name. */
function rowsOf(...names: string[]): readonly Row[] {
  const [parent] = withParentRow([], docs);
  if (parent === undefined) return [];
  return [parent, ...names.map((name): Row => ({ ...parent, name, displayName: name, kind: "file" }))];
}

function setup(shown: { readonly rows?: readonly Row[]; readonly input?: InputMode } = {}) {
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: docs });
  const runs: { readonly commandId: string; readonly extra?: RunExtra }[] = [];
  const focused: PanelIndex[] = [];
  const runtime = new FilterRuntime(
    testModuleHost(store, {
      run: (commandId, extra) => void runs.push({ commandId, ...(extra === undefined ? {} : { extra }) }),
      focusList: (panel) => void focused.push(panel),
      rowsOf: () => shown.rows ?? rowsOf("a.txt", "b.txt"),
      ...(shown.input === undefined ? {} : { input: () => shown.input ?? "fine" }),
    }),
  );
  const stop = runtime.subscribe(() => undefined);
  const tabId = activeTab(store.getState()).id;
  return { store, runtime, runs, focused, stop, tabId };
}

describe("the filter in the shell", () => {
  it("opens the active tab's filter with the typed text and asks its input for the focus", () => {
    const { runtime, store, tabId } = setup();
    expect(runtime.type("m")).toBe(true);
    runtime.type(" f");
    expect(runtime.getSnapshot().filters[tabId]?.query).toBe("m f");
    expect(runtime.getSnapshot().focus).toEqual({ tabId, token: 2 });
    const narrowing = runtime.narrowing(activeTab(store.getState()));
    expect(narrowing?.serverFilter).toBe("m f");
    // The same object while the query stays, so views keep their rows.
    expect(runtime.narrowing(activeTab(store.getState()))).toBe(narrowing);
  });

  it("takes no typing in a tab that lists nothing", () => {
    const removeKind = addKindWithoutListing();
    try {
      const [left, right] = new WorkspaceStore().getState().panels;
      const page = { ...left, tabs: [tabWithoutListing("page", docs)], activeTabId: "page" };
      const store = new WorkspaceStore({ panels: [page, right], activePanel: 0, detached: [] });
      const runtime = new FilterRuntime(testModuleHost(store));
      expect(runtime.type("m")).toBe(false);
      expect(runtime.getSnapshot().filters).toEqual({});
    } finally {
      removeKind();
    }
  });

  it("ends when the tab shows another folder, also after going back to the old one", () => {
    const { runtime, store, tabId } = setup();
    runtime.type("x");
    store.dispatch({ type: "navigate", location: { rootId: "media", segments: ["other"] } });
    expect(runtime.getSnapshot().filters[tabId]).toBeUndefined();
    store.dispatch({ type: "back" });
    expect(runtime.narrowing(activeTab(store.getState()))).toBeNull();
  });

  it("closes through its command, returning the focus to the list", () => {
    const { runtime, runs, focused, tabId } = setup();
    runtime.open(tabId);
    expect(runtime.getSnapshot().filters[tabId]).toEqual({ query: "", location: docs });
    runtime.closeByCommand(tabId);
    expect(runs).toEqual([{ commandId: "filter.close", extra: { targetTabId: tabId } }]);
    runtime.close(tabId);
    expect(runtime.getSnapshot().filters[tabId]).toBeUndefined();
    expect(focused).toEqual([0]);
  });

  it("opens the row under the cursor on Enter with the list's own command, the focus in the list", () => {
    const { runtime, store, runs, focused, tabId } = setup();
    runtime.type("t");
    store.dispatch({ type: "setCursor", name: "b.txt" });
    store.dispatch({ type: "focusPanel", panel: 1 });
    runtime.enter(tabId);
    expect(store.getState().activePanel).toBe(0);
    expect(focused).toEqual([0]);
    expect(runs).toEqual([{ commandId: "entry.open" }]);
    expect(folderIn(activeTab(store.getState())).cursor).toBe("b.txt");
  });

  it("does nothing on Enter while nothing matches, and only goes to the list on a phone", () => {
    const none = setup({ rows: rowsOf() });
    none.runtime.type("zz");
    none.runtime.enter(none.tabId);
    expect(none.runs).toEqual([]);
    expect(none.focused).toEqual([]);

    const phone = setup({ input: "coarse" });
    phone.runtime.type("a");
    phone.runtime.enter(phone.tabId);
    expect(phone.runs).toEqual([]);
    expect(phone.focused).toEqual([0]);
  });

  it("moves the cursor by a row on Up and Down with the list's own commands", () => {
    const { runtime, runs, focused, tabId } = setup();
    runtime.type("t");
    runtime.move(tabId, "down");
    runtime.move(tabId, "up");
    expect(runs.map((run) => run.commandId)).toEqual(["cursor.down", "cursor.up"]);
    expect(focused).toEqual([0, 0]);
  });

  it("takes the cursor off the parent row once a query is typed, in the list or in the input", () => {
    const { runtime, store, tabId } = setup();
    const cursor = () => folderIn(activeTab(store.getState())).cursor;
    store.dispatch({ type: "setCursor", name: ".." });
    runtime.open(tabId);
    expect(cursor()).toBe("..");
    runtime.type("t");
    expect(cursor()).toBeNull();
    store.dispatch({ type: "setCursor", name: ".." });
    runtime.setQuery(tabId, "tx");
    expect(cursor()).toBeNull();
    store.dispatch({ type: "setCursor", name: "b.txt" });
    runtime.setQuery(tabId, "txt");
    expect(cursor()).toBe("b.txt");
  });

  it("registers Filter and Close filter, bound to its tabs", async () => {
    const { runtime, tabId } = setup();
    expect(runtime.commands.map((command) => command.id)).toEqual(["filter.open", "filter.close"]);
    const open = runtime.commands[0];
    await open?.run({ workspace: undefined as never, targetTabId: tabId } as never);
    expect(runtime.getSnapshot().filters[tabId]?.query).toBe("");
  });

  it("draws an editable input at the panel's foot while the filter is open", () => {
    const { runtime, runs, focused, tabId } = setup();
    renderWithApp(runtime.panelFooter({ panel: 0, tabId }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    act(() => void runtime.type("re"));
    const input = screen.getByRole("searchbox", { name: "Filter names" });
    expect(input).toHaveProperty("value", "re");
    expect(input.ownerDocument.activeElement).toBe(input);
    // Served once: drawn again (its tab was left for a viewer), it leaves the focus where it is.
    expect(runtime.getSnapshot().focus).toBeNull();
    fireEvent.change(input, { target: { value: "rea" } });
    expect(runtime.getSnapshot().filters[tabId]?.query).toBe("rea");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(focused).toEqual([0, 0]);
    expect(runs.splice(0).map((run) => run.commandId)).toEqual(["cursor.down", "entry.open"]);
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close filter" }));
    expect(runs.map((run) => run.commandId)).toEqual(["filter.close", "filter.close"]);
  });
});
