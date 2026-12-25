import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { ViewedFile } from "../../commands/viewer-controls.ts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../../keymap/keymap.ts";
import { pageKeys } from "../../keymap/page-keys.ts";
import type { Row } from "../../listing/listing-view.ts";
import { tabName } from "../../navigation/tab-titles.ts";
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
function app() {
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

describe("opening a file in a viewer", () => {
  it("opens a tab right behind the one it came from, named after the file, in the file's folder", () => {
    const it = app();
    it.open("a.txt");
    expect(it.left()).toEqual(["a", "v1", "c"]);
    expect(it.active()).toBe("v1");
    const tab = activeTab(it.state);
    expect(tabName(tab, { roots: [], rootsLabel: "Roots" })).toBe("a.txt");
    expect(folderOf(tab)).toEqual(docs);
  });

  it("shows the tab that has the file already, in either panel, and goes back to where it was asked", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "v1", slot: { panel: 1, index: 1 } });
    it.dispatch({ type: "activateTab", tabId: "c" });
    it.open("a.txt");
    expect([it.left(), it.right(), it.active()]).toEqual([["a", "c"], ["b", "v1"], "v1"]);
    it.leave("close");
    expect([it.active(), it.right()]).toEqual(["c", ["b"]]);
  });

  it("opens another tab for another file or another viewer", () => {
    const it = app();
    it.open("a.txt");
    it.open("b.txt", "text.text", "a");
    it.open("a.txt", "log.log", "a");
    expect(it.left()).toEqual(["a", "v3", "v2", "v1", "c"]);
  });

  it("opens nothing in a full panel and says so", () => {
    const it = app();
    for (let index = 0; index < 60; index += 1) {
      it.dispatch({
        type: "openTab",
        panel: 0,
        id: `x${index}`,
        location: null,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      });
    }
    const before = it.state;
    it.open("a.txt");
    expect(it.state).toBe(before);
    expect(it.notes).toEqual([{ kind: "full", panel: 0 }]);
  });
});

describe("leaving a viewer", () => {
  it("closes it and shows the tab it came from, not its neighbour", () => {
    const it = app();
    it.open("a.txt");
    it.leave("close");
    expect([it.left(), it.active()]).toEqual([["a", "c"], "a"]);
  });

  it("leaves it open when only going back", () => {
    const it = app();
    it.open("a.txt");
    it.leave("keep");
    expect([it.left(), it.active()]).toEqual([["a", "v1", "c"], "a"]);
  });

  it("never closes a locked one", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "setLocked", tabId: "v1", locked: true });
    it.leave("close");
    expect([it.left(), it.active()]).toEqual([["a", "v1", "c"], "a"]);
  });

  it("goes to the neighbour when the tab it came from is gone, and home when none is left", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "closeTab", tabId: "a" });
    it.dispatch({ type: "setLocked", tabId: "v1", locked: true });
    it.leave("keep");
    expect(it.active()).toBe("c");
    it.dispatch({ type: "closeTab", tabId: "c" });
    expect([it.left(), it.active()]).toEqual([["v1"], "v1"]);
    it.leave("close");
    expect([it.left(), it.active()]).toEqual([["v1", "v2"], "v2"]);
    expect(folderIn(activeTab(it.state)).location).toBeNull();
  });

  it("closed from elsewhere changes neither the active tab nor the panel", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "activateTab", tabId: "b" });
    it.dispatch({ type: "closeTab", tabId: "v1" });
    expect(it.active()).toBe("b");
    expect(it.state.panels[0].activeTabId).toBe("a");
  });

  it("moved to the other panel shows the list it came from again", () => {
    const it = app();
    it.open("a.txt");
    it.dispatch({ type: "moveTab", tabId: "v1", slot: { panel: 1, index: 0 } });
    expect(it.state.panels[0].activeTabId).toBe("a");
    expect(it.active()).toBe("v1");
  });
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
    expect(it.left()).toEqual(["a", "v1", "c"]);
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
  const enabled = (it: ReturnType<typeof app>, viewers: Partial<{ count: number; full: boolean }> = {}) => {
    const { count = 1, full } = viewers;
    const at = fakeBrowseContext({
      ...it.context(),
      viewers: {
        count: () => count,
        hasOther: () => count > 1,
        view: () => undefined,
        chooseViewer: (asked: ViewedFile, tabId?: string) => void it.notes.push([asked.name, tabId]),
        ...(full === undefined ? {} : { fullWindow: { on: full, set: (on) => void it.notes.push(on) } }),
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
    expect(enabled(it, { count: 2, full: false }).ids).toEqual([]);
    it.open("a.txt");
    expect(enabled(it).ids).toEqual(["viewer.close", "viewer.back"]);
    expect(enabled(it, { count: 2, full: false }).ids).toEqual([
      "viewer.close",
      "viewer.back",
      "viewer.switch",
      "viewer.fullWindow",
    ]);
    expect(enabled(it, { full: true }).ids).toContain("viewer.inPanel");
  });

  it("ask for another viewer of this tab, and take the window and give it back", () => {
    const it = app();
    it.open("a.txt");
    void enabled(it, { count: 2 }).run("viewer.switch");
    void enabled(it, { full: false }).run("viewer.fullWindow");
    void enabled(it, { full: true }).run("viewer.inPanel");
    expect(it.notes).toEqual([["a.txt", "v1"], true, false]);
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

  it("leave the page what it needs: text, Tab and the keys of file commands", () => {
    const it = app();
    it.open("a.txt");
    const keymap = buildKeymap(DEFAULT_DESKTOP_KEYMAP, { "tab.close": ["W", "Alt+W"] });
    const keys = pageKeys(activeTab(it.state), keymap);
    for (const chord of ["Tab", "W", "F8", "Enter", "Ctrl+A", "Ctrl+C"]) expect(keys.has(chord)).toBe(false);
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
