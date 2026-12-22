// @vitest-environment happy-dom
import { activeTab, type PanelIndex } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RunExtra } from "../../features/shell/use-shell-context.ts";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { FilterRuntime } from "./filter-runtime.ts";

afterEach(cleanup);

const docs = { rootId: "media", segments: ["docs"] };

function setup() {
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: docs });
  const runs: { readonly commandId: string; readonly extra?: RunExtra }[] = [];
  const focused: { readonly panel: PanelIndex; readonly firstRow: boolean }[] = [];
  const runtime = new FilterRuntime(
    testModuleHost(store, {
      run: (commandId, extra) => void runs.push({ commandId, ...(extra === undefined ? {} : { extra }) }),
      focusList: (panel, options) => void focused.push({ panel, firstRow: options?.firstRow === true }),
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

  it("ends when the tab shows another folder, also after going back to the old one", () => {
    const { runtime, store, tabId } = setup();
    runtime.type("x");
    store.dispatch({ type: "navigate", location: { rootId: "media", segments: ["other"] } });
    expect(runtime.getSnapshot().filters[tabId]).toBeUndefined();
    store.dispatch({ type: "back" });
    expect(runtime.narrowing(activeTab(store.getState()))).toBeNull();
  });

  it("closes through its command, returning the focus to the list; Enter goes to the first row", () => {
    const { runtime, runs, focused, tabId } = setup();
    runtime.open(tabId);
    expect(runtime.getSnapshot().filters[tabId]).toEqual({ query: "", location: docs });
    runtime.closeByCommand(tabId);
    expect(runs).toEqual([{ commandId: "filter.close", extra: { targetTabId: tabId } }]);
    runtime.close(tabId);
    expect(runtime.getSnapshot().filters[tabId]).toBeUndefined();
    runtime.leave(tabId);
    expect(focused).toEqual([
      { panel: 0, firstRow: false },
      { panel: 0, firstRow: true },
    ]);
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
    renderWithApp(<>{runtime.panelFooter({ panel: 0, tabId })}</>);
    expect(screen.queryByRole("searchbox")).toBeNull();
    act(() => void runtime.type("re"));
    const input = screen.getByRole("searchbox", { name: "Filter names" });
    expect(input).toHaveProperty("value", "re");
    expect(input.ownerDocument.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "rea" } });
    expect(runtime.getSnapshot().filters[tabId]?.query).toBe("rea");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(focused).toEqual([{ panel: 0, firstRow: true }]);
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close filter" }));
    expect(runs.map((run) => run.commandId)).toEqual(["filter.close", "filter.close"]);
  });
});
