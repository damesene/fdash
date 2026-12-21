// @vitest-environment happy-dom
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  INITIAL_PAGER_VIEW,
  PULL_TO_REFRESH_PX,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash/web-core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../../../test-support/render.tsx";
import { SingleWorkspace, type SingleWorkspaceProps } from "./single-workspace.tsx";

afterEach(cleanup);

const ignore = () => undefined;

/** Two tabs in the left panel, `shown` active; both show the roots overview. */
function workspace(shown: "a" | "b"): WorkspaceState {
  let state = createWorkspace({ panels: ["left", "right"], tabs: ["a", "r"] });
  state = workspaceReducer(state, {
    type: "openTab",
    panel: 0,
    id: "b",
    location: null,
    defaults: DEFAULT_TAB_DEFAULTS,
  });
  return workspaceReducer(state, { type: "activateTab", tabId: shown });
}

function props(
  shown: "a" | "b",
  events: string[],
  overrides: Partial<SingleWorkspaceProps> = {},
): SingleWorkspaceProps {
  return {
    workspace: workspace(shown),
    pagerView: INITIAL_PAGER_VIEW,
    view: { status: "ready", error: undefined, rows: [], total: 0, fetching: false },
    roots: [],
    bookmarks: [],
    tabSets: [],
    formats: { dateFormat: "iso", sizeFormat: "binary" },
    collator: new Intl.Collator("en"),
    quickSearch: null,
    message: null,
    focusToken: 0,
    editToken: 0,
    list: {
      onRowClick: ignore,
      onRowOpen: ignore,
      onSort: ignore,
      onFocus: ignore,
      onPageSize: ignore,
      onDownloadCurrent: ignore,
    },
    onActivateTab: ignore,
    onNewTab: ignore,
    onNavigate: ignore,
    onSubmitPath: ignore,
    onPathDone: ignore,
    onSnap: ignore,
    onTabMenu: (tabId) => events.push(`menu ${tabId}`),
    onPathMenu: ignore,
    onHotlist: ignore,
    starRef: ignore,
    onLongPress: ignore,
    onRefresh: () => events.push("refresh"),
    canSwipe: () => true,
    onOpenFolder: ignore,
    onOpenTabSet: ignore,
    bookmarkActions: () => [],
    viewportWidth: () => 400,
    ...overrides,
  };
}

function touch(target: Element, type: string, point: readonly [number, number] | null, time: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: point === null ? [] : [{ clientX: point[0], clientY: point[1] }],
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  target.dispatchEvent(event);
}

/** The shown list (neighbours are hidden from the accessibility tree). */
const shownList = () => screen.getByRole("listbox");

describe("SingleWorkspace", () => {
  it("pulls to refresh after switching away from a scrolled tab (W-2)", () => {
    const events: string[] = [];
    // Listings of the neighbours never load: they only need to be rendered.
    const client = { listRoots: () => new Promise<never>(() => undefined) };
    const { rerender } = renderWithApp(<SingleWorkspace {...props("a", events)} />, client);
    const first = shownList();
    first.scrollTop = 900;
    fireEvent.scroll(first);
    rerender(<SingleWorkspace {...props("b", events)} />);
    const second = shownList();
    expect(second).not.toBe(first);
    expect(second.scrollTop).toBe(0);
    act(() => {
      touch(second, "touchstart", [200, 100], 0);
      for (let step = 1; step <= 4; step += 1)
        touch(second, "touchmove", [200, 100 + (PULL_TO_REFRESH_PX * step) / 4], step * 10);
    });
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain("Release to refresh");
    act(() => touch(second, "touchend", null, 60));
    expect(events).toEqual(["refresh"]);
  });

  it("opens no tab menu for a long-press on New tab after a tab was pressed (W-6)", async () => {
    const events: string[] = [];
    renderWithApp(<SingleWorkspace {...props("a", events)} />, {
      listRoots: () => new Promise<never>(() => undefined),
    });
    const tabs = screen.getByRole("tablist", { name: "Tabs" });
    fireEvent.pointerDown(screen.getAllByRole("tab")[1] as Element);
    fireEvent.pointerUp(screen.getAllByRole("tab")[1] as Element);
    const plus = screen.getByRole("button", { name: "New tab" });
    fireEvent.pointerDown(plus);
    touch(plus, "touchstart", [200, 20], 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    touch(plus, "touchend", null, 500);
    expect(events).toEqual([]);
    // A long-press on a tab still opens its menu.
    fireEvent.pointerDown(screen.getAllByRole("tab")[0] as Element);
    touch(tabs, "touchstart", [200, 20], 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(events).toEqual(["menu a"]);
  });
});
