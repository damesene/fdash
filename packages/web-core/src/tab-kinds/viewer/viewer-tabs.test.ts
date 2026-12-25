import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { ViewedFile } from "../../commands/viewer-controls.ts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../../keymap/keymap.ts";
import { pageKeys } from "../../keymap/page-keys.ts";
import type { Layout } from "../../layout/layout-policy.ts";
import type { Row } from "../../listing/listing-view.ts";
import { tabName } from "../../navigation/tab-titles.ts";
import { resolveTransferTarget } from "../../targets/target-resolver.ts";
import { fakeBrowseContext, folderIn } from "../../testing/index.ts";
import { workspaceReducer } from "../../workspace/workspace.ts";
import { encodeWorkspaceLayout, restoreWorkspace } from "../../workspace/workspace-layout.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  findTab,
  folderOf,
  type WorkspaceAction,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { VIEWER_TAB_COMMANDS } from "./commands.ts";
import {
  followShownFile,
  leaveViewer,
  openViewer,
  saveViewState,
  switchViewer,
  viewerData,
} from "./index.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["Docs"] };
const file = (name: string): VfsPathDto => ({ rootId: "media", segments: ["Docs", name] });

/** Left panel: tabs "a" (Docs, active) and "c"; right panel: "b". */
function app(layout: Layout = "dual") {
  let state: WorkspaceState = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] });
  let next = 0;
  const notes: unknown[] = [];
  const dispatch = (action: WorkspaceAction) => {
    state = workspaceReducer(state, action);
  };
  const context = () => ({
    workspace: state,
    dispatch,
    newTabId: () => `v${++next}`,
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    homeFolder: null,
    noteTabMove: (note: unknown) => void notes.push(note),
    layout,
  });
  dispatch({ type: "navigate", location: docs });
  dispatch({ type: "openTab", panel: 0, id: "c", location: null, defaults: DEFAULT_TAB_DEFAULTS });
  dispatch({ type: "activateTab", tabId: "a" });
  return {
    get state() {
      return state;
    },
    dispatch,
    context,
    notes,
    open: (name: string, viewerId = "text.text", opener: string | null = activeTab(state).id) =>
      openViewer(context(), { viewerId, path: file(name), opener }),
    leave: (how: "close" | "keep") => leaveViewer(context(), how),
    left: () => state.panels[0].tabs.map((tab) => tab.id),
    right: () => state.panels[1].tabs.map((tab) => tab.id),
    active: () => activeTab(state).id,
  };
}

/** The tab each panel shows. */
const shownIn = (it: ReturnType<typeof app>) => it.state.panels.map((panel) => panel.activeTabId);

const fill = (it: ReturnType<typeof app>, panel: 0 | 1) => {
  for (let index = 0; index < 60; index += 1) {
    it.dispatch({
      type: "openTab",
      panel,
      id: `x${index}`,
      location: null,
      defaults: DEFAULT_TAB_DEFAULTS,
      background: true,
    });
  }
};

/** Another tab of the right panel, behind "b", which stays shown. */
const addToRight = (it: ReturnType<typeof app>, id: string) =>
  it.dispatch({
    type: "openTab",
    panel: 1,
    id,
    location: null,
    defaults: DEFAULT_TAB_DEFAULTS,
    background: true,
  });

describe("opening a file in a viewer", () => {
  it("opens a tab at the end of the other panel, active and named after the file, in the file's folder", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    expect([it.left(), it.right()]).toEqual([
      ["a", "c"],
      ["b", "d", "v1"],
    ]);
    expect([it.active(), shownIn(it)]).toEqual(["v1", ["a", "v1"]]);
    const tab = activeTab(it.state);
    expect(tabName(tab, { roots: [], rootsLabel: "Roots" })).toBe("a.txt");
    expect(folderOf(tab)).toEqual(docs);
  });

  it("opens right behind the tab it came from where one tab is shown", () => {
    const it = app("single");
    it.open("a.txt");
    expect([it.left(), it.right(), it.active()]).toEqual([["a", "v1", "c"], ["b"], "v1"]);
  });

  it("takes the panel opposite the tab it came from, whichever panel is active by then", () => {
    const it = app();
    it.dispatch({ type: "activateTab", tabId: "b" });
    it.open("a.txt", "text.text", "a");
    expect([it.left(), it.right()]).toEqual([
      ["a", "c"],
      ["b", "v1"],
    ]);
    it.open("b.txt", "text.text", "b");
    expect(it.left()).toEqual(["a", "c", "v2"]);
  });

  it("takes the panel opposite the active tab when the one it came from is gone", () => {
    const it = app();
    it.dispatch({ type: "activateTab", tabId: "b" });
    it.open("a.txt", "text.text", "gone");
    expect([it.left(), it.right()]).toEqual([["a", "c", "v1"], ["b"]]);
  });

  it("shows the tab that has the file already, in either panel, and goes back to where it was asked", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "v1", slot: { panel: 0, index: 0 } });
    it.dispatch({ type: "activateTab", tabId: "c" });
    it.open("a.txt");
    expect([it.left(), it.right(), it.active()]).toEqual([["v1", "a", "c"], ["b"], "v1"]);
    it.leave("close");
    expect([it.active(), it.left()]).toEqual(["c", ["a", "c"]]);
  });

  it("opens another tab for another file or another viewer", () => {
    const it = app();
    it.open("a.txt");
    it.open("b.txt", "text.text", "a");
    it.open("a.txt", "log.log", "a");
    expect(it.right()).toEqual(["b", "v1", "v2", "v3"]);
  });

  it("opens nothing when the other panel is full and says so", () => {
    const it = app();
    fill(it, 1);
    const before = it.state;
    it.open("a.txt");
    expect(it.state).toBe(before);
    expect(it.notes).toEqual([{ kind: "full", panel: 1 }]);
  });

  it("opens in the other panel when only its own is full", () => {
    const it = app();
    fill(it, 0);
    it.open("a.txt");
    expect([it.right(), it.notes]).toEqual([["b", "v1"], []]);
  });

  it("leaves copy and move without a folder opposite, so they ask for the target", () => {
    const it = app();
    it.open("a.txt");
    it.leave("keep");
    expect(resolveTransferTarget(it.state, "dual")).toEqual({ kind: "ask", reason: "noFolderOpposite" });
  });
});

describe("leaving a viewer", () => {
  it("closes it, goes back to its list, and the other panel shows what the viewer covered", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.leave("close");
    expect([it.right(), it.active(), shownIn(it)]).toEqual([["b", "d"], "a", ["a", "b"]]);
  });

  it("closes several one by one, each showing what it covered", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.leave("keep");
    it.open("b.txt");
    it.leave("close");
    expect([it.active(), shownIn(it)]).toEqual(["a", ["a", "v1"]]);
    it.dispatch({ type: "activateTab", tabId: "v1" });
    it.leave("close");
    expect([it.active(), shownIn(it)]).toEqual(["a", ["a", "b"]]);
  });

  it("passes over a covered tab that was closed meanwhile", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.open("b.txt", "text.text", "a");
    it.dispatch({ type: "closeTab", tabId: "v1" });
    it.leave("close");
    expect(shownIn(it)).toEqual(["a", "b"]);
  });

  it("shows what it covered last when its file was asked for again", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.dispatch({ type: "activateTab", tabId: "d" });
    it.dispatch({ type: "activateTab", tabId: "a" });
    it.open("a.txt");
    it.leave("close");
    expect(shownIn(it)).toEqual(["a", "d"]);
  });

  it("stays where it is, on screen, when only going back", () => {
    const it = app();
    it.open("a.txt");
    it.leave("keep");
    expect([it.right(), it.active(), shownIn(it)]).toEqual([["b", "v1"], "a", ["a", "v1"]]);
  });

  it("never closes a locked one", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "setLocked", tabId: "v1", locked: true });
    it.leave("close");
    expect([it.right(), it.active()]).toEqual([["b", "v1"], "a"]);
  });

  it("stays in its panel when the tab it came from is gone, and goes home when no other is left", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.dispatch({ type: "closeTab", tabId: "a" });
    it.dispatch({ type: "setLocked", tabId: "v1", locked: true });
    it.leave("keep");
    expect(it.active()).toBe("b");
    it.dispatch({ type: "closeTab", tabId: "b" });
    it.dispatch({ type: "closeTab", tabId: "d" });
    expect([it.right(), it.active()]).toEqual([["v1"], "v1"]);
    it.leave("close");
    expect([it.right(), it.active()]).toEqual([["v1", "v2"], "v2"]);
    expect(folderIn(activeTab(it.state)).location).toBeNull();
  });

  it("goes back to the tab it came from wherever that was moved", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "a", slot: { panel: 1, index: 0 } });
    it.dispatch({ type: "activateTab", tabId: "v1" });
    it.leave("close");
    expect([it.right(), it.active()]).toEqual([["a", "b"], "a"]);
  });

  it("closed from elsewhere changes neither the active tab nor the panel", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.dispatch({ type: "activateTab", tabId: "a" });
    it.dispatch({ type: "closeTab", tabId: "v1" });
    expect([it.active(), shownIn(it)]).toEqual(["a", ["a", "b"]]);
  });

  it("moved into the panel it came from uncovers the other one", () => {
    const it = app();
    addToRight(it, "d");
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "v1", slot: { panel: 0, index: 0 } });
    expect([it.active(), shownIn(it)]).toEqual(["v1", ["v1", "b"]]);
    it.leave("close");
    expect(shownIn(it)).toEqual(["a", "b"]);
  });

  it("uncovers the same tab after the panels were swapped, after a reload and from its own window", () => {
    const open = () => {
      const it = app();
      addToRight(it, "d");
      it.open("a.txt");
      return it;
    };
    const swapped = open();
    swapped.dispatch({ type: "swapPanels" });
    swapped.dispatch({ type: "closeTab", tabId: "v1" });
    expect(shownIn(swapped)).toEqual(["b", "a"]);

    const moved = open();
    moved.dispatch({ type: "detachTab", tabId: "v1", windowId: "w" });
    expect([moved.active(), shownIn(moved)]).toEqual(["a", ["a", "b"]]);

    const stored: unknown = JSON.parse(
      JSON.stringify(encodeWorkspaceLayout(open().state, DEFAULT_TAB_DEFAULTS)),
    );
    let id = 0;
    const back = restoreWorkspace(stored, { panels: ["l", "r"], newTabId: () => `n${++id}` })?.workspace;
    if (back === undefined) throw new Error("Nothing was restored");
    const [, right] = back.panels;
    const closed = workspaceReducer(back, { type: "closeTab", tabId: right.activeTabId });
    expect(closed.panels[1].activeTabId).toBe(right.tabs[0]?.id);
  });

  it.each(["closed", "in a window of its own"])(
    "uncovers the same tab after a reload when the tab it came from is %s",
    (gone) => {
      const it = app();
      it.open("a.txt");
      // From a viewer, as only such a tab can have a window of its own; it opens on the left, over "a".
      it.open("b.txt");
      expect(shownIn(it)).toEqual(["v2", "v1"]);
      it.dispatch(
        gone === "closed"
          ? { type: "closeTab", tabId: "v1" }
          : { type: "detachTab", tabId: "v1", windowId: "w" },
      );
      const stored: unknown = JSON.parse(
        JSON.stringify(encodeWorkspaceLayout(it.state, DEFAULT_TAB_DEFAULTS)),
      );
      let id = 0;
      const back = restoreWorkspace(stored, { panels: ["l", "r"], newTabId: () => `n${++id}` })?.workspace;
      const left = back?.panels[0];
      const viewer = left?.tabs.find((tab) => tab.id === left.activeTabId);
      if (back === undefined || left === undefined || viewer === undefined) throw new Error("Not restored");
      expect(viewerData(viewer)?.opener).toBeNull();
      const closed = workspaceReducer(back, { type: "closeTab", tabId: viewer.id });
      expect(closed.panels[0].activeTabId).toBe(left.tabs[0]?.id);
    },
  );
});

describe("a viewer whose page shows another file", () => {
  const row = (name: string): Row => ({
    name,
    displayName: name,
    kind: "file",
    mtimeMs: 0,
    isHidden: false,
    path: file(name),
    readOnly: false,
  });

  it("is named after it, and the cursor of the list it came from follows", () => {
    const it = app();
    it.open("a.png");
    followShownFile({ ...it.context(), rowsOfTab: () => [row("a.png"), row("b.png")] }, "v1", file("b.png"));
    expect(tabName(activeTab(it.state), { roots: [], rootsLabel: "Roots" })).toBe("b.png");
    const opener = findTab(it.state, "a");
    expect(opener === undefined ? undefined : folderIn(opener).cursor).toBe("b.png");
  });

  it("leaves the cursor for a file the list does not show, or before it was shown", () => {
    const it = app();
    it.open("a.png");
    const before = findTab(it.state, "a");
    followShownFile({ ...it.context(), rowsOfTab: () => [row("a.png")] }, "v1", file("hidden.png"));
    followShownFile({ ...it.context(), rowsOfTab: () => undefined }, "v1", file("b.png"));
    expect(findTab(it.state, "a")).toBe(before);
  });

  it("keeps its tab when another viewer is chosen for the file", () => {
    const it = app();
    it.open("a.log");
    switchViewer(it.context(), "v1", "log.log");
    expect(it.right()).toEqual(["b", "v1"]);
    expect(viewerData(activeTab(it.state))).toMatchObject({ viewerId: "log.log", path: file("a.log") });
  });
});

describe("the view state of a page", () => {
  const stateOf = (it: ReturnType<typeof app>) => viewerData(activeTab(it.state))?.state;
  const saved = () => {
    const it = app();
    it.open("a.txt");
    expect(stateOf(it)).toBeNull();
    saveViewState(it.context(), "v1", { viewerId: "text.text", path: file("a.txt"), state: { offset: 7 } });
    return it;
  };

  it("is kept with the tab, also when the file is opened again or the page names it again", () => {
    const it = saved();
    it.dispatch({ type: "activateTab", tabId: "c" });
    it.open("a.txt");
    followShownFile({ ...it.context(), rowsOfTab: () => undefined }, "v1", file("a.txt"));
    expect(viewerData(activeTab(it.state))).toMatchObject({ opener: "c", state: { offset: 7 } });
  });

  it("is dropped with its file or its viewer, and a late word of the old one is not taken", () => {
    const stepped = saved();
    followShownFile({ ...stepped.context(), rowsOfTab: () => undefined }, "v1", file("b.txt"));
    expect(stateOf(stepped)).toBeNull();
    // What the page said of the file it left comes late.
    saveViewState(stepped.context(), "v1", {
      viewerId: "text.text",
      path: file("a.txt"),
      state: { offset: 9 },
    });
    expect(stateOf(stepped)).toBeNull();
    const switched = saved();
    switchViewer(switched.context(), "v1", "log.log");
    expect(stateOf(switched)).toBeNull();
    saveViewState(switched.context(), "v1", {
      viewerId: "text.text",
      path: file("a.txt"),
      state: { offset: 9 },
    });
    expect(stateOf(switched)).toBeNull();
  });
});

describe("the stored workspace", () => {
  it("brings viewers back with the tab they came from, under new ids", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "v1", slot: { panel: 1, index: 0 } });
    const stored = JSON.parse(
      JSON.stringify(encodeWorkspaceLayout(it.state, DEFAULT_TAB_DEFAULTS)),
    ) as unknown;
    let id = 0;
    const back = restoreWorkspace(stored, { panels: ["l", "r"], newTabId: () => `n${++id}` })?.workspace;
    if (back === undefined) throw new Error("Nothing was restored");
    const viewer = activeTab(back);
    expect(viewerData(viewer)).toEqual({
      viewerId: "text.text",
      path: file("a.txt"),
      opener: "n1",
      state: null,
    });
    expect(back.panels[0].tabs[0]?.id).toBe("n1");
  });

  it("brings the view state back, and drops one that cannot be used", () => {
    const it = app();
    it.open("a.txt");
    saveViewState(it.context(), "v1", { viewerId: "text.text", path: file("a.txt"), state: { offset: 7 } });
    const stored = JSON.stringify(encodeWorkspaceLayout(it.state, DEFAULT_TAB_DEFAULTS));
    const stateIn = (text: string) => {
      let id = 0;
      const ids = { panels: ["l", "r"] as const, newTabId: () => `n${++id}` };
      const back = restoreWorkspace(JSON.parse(text) as unknown, ids)?.workspace;
      return back === undefined ? undefined : viewerData(activeTab(back))?.state;
    };
    expect(stateIn(stored)).toEqual({ offset: 7 });
    expect(stateIn(stored.replace('{"offset":7}', `"${"x".repeat(16 * 1024)}"`))).toBeNull();
    // Only the state is lost, not the tab.
    expect(stateIn(stored.replace('{"offset":7}', `${"[".repeat(5000)}${"]".repeat(5000)}`))).toBeNull();
  });
});

describe("the commands and keys of a viewer", () => {
  const enabled = (it: ReturnType<typeof app>, viewers: { readonly count?: number } = {}) => {
    const { count = 1 } = viewers;
    const at = fakeBrowseContext({
      ...it.context(),
      viewers: {
        count: () => count,
        hasOther: () => count > 1,
        view: () => undefined,
        chooseViewer: (asked: ViewedFile, tabId?: string) => void it.notes.push([asked.name, tabId]),
      },
    });
    const commands = VIEWER_TAB_COMMANDS.filter((command) => command.isEnabled?.(at) === true);
    return {
      ids: commands.map((command) => command.id),
      run: (id: string) => commands.find((command) => command.id === id)?.run(at),
    };
  };

  it("run only while a viewer is the active tab", () => {
    const it = app();
    expect(enabled(it, { count: 2 }).ids).toEqual([]);
    it.open("a.txt");
    expect(enabled(it).ids).toEqual(["viewer.close", "viewer.back"]);
    expect(enabled(it, { count: 2 }).ids).toEqual(["viewer.close", "viewer.back", "viewer.switch"]);
  });

  it("ask for another viewer of this tab", () => {
    const it = app();
    it.open("a.txt");
    void enabled(it, { count: 2 }).run("viewer.switch");
    expect(it.notes).toEqual([["a.txt", "v1"]]);
  });

  it("switch panels with Tab and Shift+Tab, but only where there is another panel and the user kept the keys", () => {
    const it = app();
    it.open("a.txt");
    const tab = activeTab(it.state);
    const other = (overrides: Record<string, string[]>, canRun = true) => {
      const keys = pageKeys(tab, buildKeymap(DEFAULT_DESKTOP_KEYMAP, overrides), () => canRun);
      return [...keys].filter(([, id]) => id === "panel.focusOther").map(([chord]) => chord);
    };
    expect(other({})).toEqual(["Tab", "Shift+Tab"]);
    expect(other({}, false)).toEqual([]);
    expect(other({ "panel.focusOther": ["Ctrl+Period"] })).toEqual(["Ctrl+Period"]);
    // Text in the page stays text.
    expect(other({ "panel.focusOther": ["Q", "Tab"] })).toEqual(["Tab"]);
  });

  it("follow the user's key for View, and Escape closes", () => {
    const it = app();
    it.open("a.txt");
    const keys = pageKeys(
      activeTab(it.state),
      buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "entry.view": ["Alt+V"] }),
    );
    expect(keys.get("Alt+V")).toBe("viewer.back");
    expect(keys.get("Escape")).toBe("viewer.close");
    expect(keys.has("F3")).toBe(false);
    expect(keys.get("Alt+Period")).toBe("tab.next");
  });

  // Tab is no longer the page's: the owner wants it to switch panels as in a list (2026-12-25).
  it("leave the page what it needs: text and the keys of file commands", () => {
    const it = app();
    it.open("a.txt");
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "tab.close": ["W", "Alt+W"] });
    const keys = pageKeys(activeTab(it.state), keymap);
    for (const chord of ["W", "F8", "Enter", "Ctrl+A", "Ctrl+C"]) expect(keys.has(chord)).toBe(false);
    expect(keys.get("Alt+W")).toBe("tab.close");
    // Not for the page, but not for the browser either: it would load the app again.
    expect(keys.get("F5")).toBe("entry.copy");
    // Copying text in a page is the page's, whatever Copy is bound to.
    const copy = pageKeys(
      activeTab(it.state),
      buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "entry.copy": ["Ctrl+C"] }),
    );
    expect([copy.has("Ctrl+C"), copy.has("F5")]).toEqual([false, false]);
  });
});
