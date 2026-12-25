import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addKindWithoutListing, folderIn, tabWithoutListing } from "../testing/index.ts";
import { MemoryNavigationHistory } from "../testing/memory-navigation-history.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { NavigationController } from "./navigation-controller.ts";

const work = { rootId: "work", segments: [] };
const src = { rootId: "work", segments: ["src"] };
const zip = {
  rootId: "work",
  mount: { source: { rootId: "work", segments: ["src", "a.zip"] }, providerId: "zip" },
  segments: [],
};

let removeKind: () => void;
beforeAll(() => {
  removeKind = addKindWithoutListing();
});
afterAll(() => removeKind());

/** Tabs "a" (left) and "b" (right) list folders; the left panel also holds `pages`, which Back leaves. */
function workspaceWith(pages: readonly TabState[], active = "a"): WorkspaceState {
  const base = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] });
  const [left, right] = base.panels;
  return { ...base, panels: [{ ...left, tabs: [...left.tabs, ...pages], activeTabId: active }, right] };
}

const page = (id: string, locked = false): TabState => ({ ...tabWithoutListing(id, work), locked });

/** The app: Back in a page closes it, or goes to the first other tab when it is locked. */
function start(initial: WorkspaceState, history = new MemoryNavigationHistory()) {
  let state = initial;
  const listeners = new Set<() => void>();
  const dispatch = (action: WorkspaceAction) => {
    const next = workspaceReducer(state, action);
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const controller = new NavigationController({
    history,
    workspace: {
      getState: () => state,
      dispatch,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      newTabId: () => "new",
      tabDefaults: DEFAULT_TAB_DEFAULTS,
    },
    resolve: () => Promise.resolve({ ok: false, error: "unexpected" }),
  });
  const left: string[] = [];
  const stop = controller.start(
    () => undefined,
    () => {
      const tab = activeTab(state);
      left.push(tab.id);
      const other = state.panels[state.activePanel].tabs.find((each) => each.id !== tab.id);
      if (!tab.locked) dispatch({ type: "closeTab", tabId: tab.id });
      else if (other !== undefined) dispatch({ type: "activateTab", tabId: other.id });
    },
    () => undefined,
  );
  const press = (key: "back" | "forward") => {
    history[key]();
    history.settle();
  };
  return {
    history,
    controller,
    stop,
    dispatch,
    left,
    press,
    activate: (tabId: string) => {
      dispatch({ type: "activateTab", tabId });
      history.settle();
    },
    active: () => activeTab(state).id,
    folder: (panel: 0 | 1) => folderIn(activeTab(state, panel)).location,
    /** The number of entries up to the current one, and all. */
    entries: () => ({ at: history.snapshot().index + 1, all: history.snapshot().entries.length }),
  };
}

describe("Back in a tab that Back leaves", () => {
  it("leaves the tab first, then changes folders", () => {
    const app = start(workspaceWith([page("p")]));
    app.dispatch({ type: "navigate", location: work });
    app.activate("p");
    expect(app.entries()).toEqual({ at: 3, all: 3 });
    app.press("back");
    expect(app.left).toEqual(["p"]);
    expect(app.active()).toBe("a");
    expect(app.folder(0)).toEqual(work);
    app.press("back");
    expect(app.folder(0)).toBeNull();
    expect(app.left).toEqual(["p"]);
  });

  it("has one entry for all such tabs, and leaves the one shown", () => {
    const app = start(workspaceWith([page("p"), page("q")]));
    app.activate("p");
    app.activate("q");
    app.activate("p");
    expect(app.entries()).toEqual({ at: 2, all: 2 });
    app.press("back");
    expect(app.left).toEqual(["p"]);
  });

  it("takes the entry away when a folder tab is activated, and Forward finds nothing there", () => {
    const app = start(workspaceWith([page("p")]));
    app.activate("p");
    app.activate("a");
    expect(app.entries().at).toBe(1);
    app.press("forward");
    expect(app.entries().at).toBe(1);
    expect(app.active()).toBe("a");
    app.activate("p");
    expect(app.entries()).toEqual({ at: 2, all: 2 });
    expect(app.left).toEqual([]);
  });

  it("keeps the entry on top of a folder change in the other panel", () => {
    const app = start(workspaceWith([page("p")]));
    app.activate("b");
    app.dispatch({ type: "navigate", location: zip });
    app.activate("p");
    expect(app.entries()).toEqual({ at: 3, all: 3 });
    // Without the user: the archive closed, so the other panel shows the folder it lies in.
    app.dispatch({ type: "leaveMounts", roots: [zip] });
    expect(app.folder(1)).toEqual(src);
    expect(app.entries()).toEqual({ at: 4, all: 4 });
    app.press("back");
    expect(app.left).toEqual(["p"]);
    app.press("back");
    expect(app.active()).toBe("b");
    expect(app.folder(1)).toEqual(zip);
  });

  it("closes one such tab after the other, then changes folders", () => {
    const base = workspaceWith([page("p"), page("q")], "p");
    const [left, right] = base.panels;
    const app = start({ ...base, panels: [{ ...left, tabs: left.tabs.slice(1) }, right] });
    app.activate("b");
    app.dispatch({ type: "navigate", location: src });
    app.activate("q");
    app.press("back");
    expect(app.active()).toBe("p");
    app.press("back");
    expect(app.left).toEqual(["q", "p"]);
    expect(app.folder(1)).toEqual(src);
    app.press("back");
    expect(app.folder(1)).toBeNull();
    expect(app.left).toEqual(["q", "p"]);
  });

  it("closes only the tab when the browser passes over the folder change below the entry Back added", () => {
    const base = workspaceWith([page("p"), page("q")], "p");
    const [left, right] = base.panels;
    const app = start({ ...base, panels: [{ ...left, tabs: left.tabs.slice(1) }, right] });
    app.activate("b");
    app.dispatch({ type: "navigate", location: src });
    app.activate("q");
    app.press("back");
    const { at } = app.entries();
    // Two entries at once, as Chrome does for an entry added without a click or key.
    app.history.go(-2);
    app.history.settle();
    expect(app.left).toEqual(["q", "p"]);
    expect(app.folder(1)).toEqual(src);
    expect(app.entries().at).toBe(at - 1);
    app.press("back");
    expect(app.folder(1)).toBeNull();
  });

  it("lets a dialog over the tab close first", () => {
    const app = start(workspaceWith([page("p")]));
    app.activate("p");
    const closed: string[] = [];
    app.controller.pushBackEntry(() => closed.push("dialog"));
    app.press("back");
    expect([closed, app.left]).toEqual([["dialog"], []]);
    app.press("back");
    expect(app.left).toEqual(["p"]);
  });
});

describe("Back in locked tabs that Back leaves", () => {
  it("goes from one to the other and then out, never back and forth", () => {
    const history = new MemoryNavigationHistory();
    const both = workspaceWith([page("p", true), page("q", true)]);
    const [left, right] = both.panels;
    const app = start(
      { ...both, panels: [{ ...left, tabs: left.tabs.slice(1), activeTabId: "p" }, right] },
      history,
    );
    app.activate("q");
    app.press("back");
    expect(app.active()).toBe("p");
    // No entry was added by Back: the next one leaves the page (here: the first entry).
    expect(app.entries().at).toBe(1);
    app.press("back");
    expect(app.left).toEqual(["q"]);
    // The user activates one: Back leaves it again.
    app.activate("q");
    app.press("back");
    expect(app.left).toEqual(["q", "q"]);
  });

  it("uses the entry up in the only tab of its panel", () => {
    const base = workspaceWith([page("p", true)]);
    const [left, right] = base.panels;
    const alone: WorkspaceState = {
      ...base,
      activePanel: 1,
      panels: [{ ...left, tabs: left.tabs.slice(1), activeTabId: "p" }, right],
    };
    const app = start(alone);
    app.activate("p");
    app.press("back");
    expect([app.left, app.active()]).toEqual([["p"], "p"]);
    app.press("back");
    expect(app.left).toEqual(["p"]);
    expect(app.entries().at).toBe(1);
  });
});

describe("after a reload", () => {
  it("takes over the entry the browser still shows and adds none", () => {
    const first = start(workspaceWith([page("p")]));
    first.dispatch({ type: "navigate", location: work });
    first.activate("p");
    first.stop();
    const again = start(workspaceWith([page("p")], "p"), first.history.reload("load-2"));
    expect(again.entries()).toEqual({ at: 3, all: 3 });
    again.press("back");
    expect(again.left).toEqual(["p"]);
    expect(again.entries().at).toBe(2);
  });

  it("adds none when the browser has none", () => {
    const app = start(workspaceWith([page("p")], "p"));
    expect(app.entries()).toEqual({ at: 1, all: 1 });
  });
});
