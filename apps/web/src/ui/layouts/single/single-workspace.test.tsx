// @vitest-environment happy-dom
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  INITIAL_PAGER_VIEW,
  PULL_TO_REFRESH_PX,
  type WorkspaceState,
  workspaceReducer,
} from "@fdash-app/web-core";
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
    view: { status: "ready", error: undefined, rows: [], total: 0, fetching: false, narrowed: null },
    roots: [],
    formats: { dateFormat: "iso", sizeFormat: "binary" },
    collator: new Intl.Collator("en"),
    narrowing: () => null,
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
    onNavigate: ignore,
    onSubmitPath: ignore,
    onPathDone: ignore,
    onSnap: ignore,
    onPathMenu: ignore,
    pathRowEnd: null,
    onLongPress: ignore,
    listGesture: {
      move: (state) => {
        const atTop = state !== null && state.listAtTop && state.dy >= PULL_TO_REFRESH_PX;
        if (atTop && !events.includes("pulled at the top")) events.push("pulled at the top");
      },
      end: (kind) => events.push(`end ${kind}`),
    },
    listOverlay: () => null,
    canSwipe: () => true,
    onOpenFolder: ignore,
    placesSections: null,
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
  it("reports a pull at the list's top after switching away from a scrolled tab (W-2)", () => {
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
    expect(events).toEqual(["pulled at the top"]);
    act(() => touch(second, "touchend", null, 60));
    expect(events).toEqual(["pulled at the top", "end refresh"]);
  });
});
