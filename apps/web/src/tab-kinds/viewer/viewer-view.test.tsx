// @vitest-environment happy-dom

import { activeTab, openViewer, type ViewerOption } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameDesk } from "../../features/frames/frame-desk.ts";
import { FrameDeskProvider } from "../../features/frames/frame-desk-context.ts";
import {
  type ButtonCommand,
  ViewersProvider,
  type ViewersView,
} from "../../features/viewers/viewers-context.ts";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { ViewerView } from "./viewer-view.tsx";

afterEach(cleanup);

const TEXT = { id: "text.text", title: "Text viewer", pluginId: "text" } as ViewerOption;

const COMMANDS: Readonly<Record<string, ButtonCommand>> = {
  "viewer.switch": { titleKey: "commands.viewer.switch", icon: "openWith" },
  "tab.detach": { titleKey: "commands.tab.detach", icon: "detachTab" },
};

/** A viewer's tab on notes.txt with its header; `desk` holds its page as if it were loaded. */
function show(options: Partial<ViewersView> = {}, outside = false) {
  const store = new WorkspaceStore();
  const { getState: workspace, dispatch, newTabId } = store;
  openViewer(
    { workspace: workspace(), dispatch, newTabId, noteTabMove: () => undefined, layout: "dual" },
    { viewerId: TEXT.id, path: { rootId: "media", segments: ["notes.txt"] }, opener: null },
  );
  const tab = activeTab(workspace());
  const desk = new FrameDesk();
  const page = { tabId: tab.id, page: "text" };
  desk.keep([page], [page], { hidden: 0 });
  const focused = vi.fn();
  desk.onFocusPage(tab.id, focused, () => true);
  const run = vi.fn();
  const view = {
    loaded: true,
    viewerOf: () => TEXT,
    pageOf: () => undefined,
    run,
    commandOn: (_tabId: string, id: string) => COMMANDS[id],
    ...options,
  };
  const ui = (token: number, shown = true) => (
    <FrameDeskProvider value={desk}>
      <ViewersProvider value={view}>
        <input aria-label="Elsewhere" />
        {shown ? <ViewerView tab={tab} form="panel" active focusToken={token} /> : null}
      </ViewersProvider>
    </FrameDeskProvider>
  );
  const { rerender } = renderWithApp(ui(1, !outside));
  return { desk, tab, run, focused, rerender: (token: number) => rerender(ui(token)) };
}

const focusOf = () => screen.getByLabelText("Elsewhere").ownerDocument.activeElement;

describe("ViewerView", () => {
  it("is named after the file and runs its commands on its own tab", () => {
    const { run, tab } = show();
    const region = screen.getByRole("region", { name: "notes.txt" });
    for (const name of ["Open with another viewer", "Move to a new window"])
      fireEvent.click(within(region).getByRole("button", { name }));
    // No Close: the tab has its own X. "Attach back" cannot run here.
    expect(within(region).getAllByRole("button")).toHaveLength(2);
    expect(run.mock.calls).toEqual([
      [tab.id, "viewer.switch"],
      [tab.id, "tab.detach"],
    ]);
  });

  it("has no button where no command can run (touch), and the focus the page hands back is on its name", () => {
    const { desk, tab } = show({ commandOn: () => undefined });
    expect(screen.queryByRole("button")).toBeNull();
    act(() => desk.leaveFocus(tab.id));
    expect(focusOf()).toBe(screen.getByRole("heading", { name: "notes.txt" }));
  });

  it("asks for the focus for its page when it appears and nothing else has it, and at every new token", () => {
    const { focused, rerender } = show();
    expect(focused).toHaveBeenCalledTimes(1);
    rerender(1);
    expect(focused).toHaveBeenCalledTimes(1);
    rerender(2);
    expect(focused).toHaveBeenCalledTimes(2);
  });

  it("takes the focus at the first token given to it later, whoever has it (Tab from the other panel)", () => {
    const { focused, rerender } = show({}, true);
    act(() => screen.getByLabelText("Elsewhere").focus());
    rerender(0);
    expect(focused).not.toHaveBeenCalled();
    rerender(1);
    expect(focused).toHaveBeenCalledTimes(1);
  });

  it("leaves the focus on the control the user is on when it appears", () => {
    const { focused, rerender } = show({}, true);
    act(() => screen.getByLabelText("Elsewhere").focus());
    rerender(1);
    expect(screen.getByRole("region")).toBeTruthy();
    expect(focused).not.toHaveBeenCalled();
  });

  it("stands for its page in the Tab order, except right after the page handed the focus back", () => {
    const { desk, tab } = show();
    const place = screen.getByRole("group", { name: "notes.txt" });
    expect(place.tabIndex).toBe(0);
    act(() => desk.leaveFocus(tab.id));
    expect(focusOf()).toBe(screen.getByRole("button", { name: "Move to a new window" }));
    expect(place.tabIndex).toBe(-1);
    act(() => screen.getByLabelText("Elsewhere").focus());
    expect(place.tabIndex).toBe(0);
  });

  it("says that the plugin is gone, with the focus on its header", () => {
    show({ viewerOf: () => undefined });
    expect(screen.getByRole("region", { name: "notes.txt" }).textContent).toContain("is not there");
    expect(focusOf()).toBe(screen.getByRole("button", { name: "Move to a new window" }));
  });

  it("does not call a plugin gone while the plugins are not known", () => {
    show({ viewerOf: () => undefined, loaded: false });
    expect(screen.getByRole("region", { name: "notes.txt" }).textContent).not.toContain("is not there");
  });
});
