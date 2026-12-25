import { MAX_TABS_PER_PANEL, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP } from "../../keymap/keymap.ts";
import { pageKeys } from "../../keymap/page-keys.ts";
import type { Layout } from "../../layout/layout-policy.ts";
import { tabName } from "../../navigation/tab-titles.ts";
import { fakeBrowseContext } from "../../testing/index.ts";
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
import { copiedKind } from "../tab-questions.ts";
import { PAGE_TAB_COMMANDS } from "./commands.ts";
import { handFiles, openPage, pageData, savePageState } from "./index.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["Docs"] };
const FILES = [
  { path: { rootId: "media", segments: ["Docs", "a.txt"] }, displayName: "a.txt", kind: "file" as const },
];

/** Left panel: tabs "a" (Docs, active) and "c"; right panel: "b". */
function app() {
  let state: WorkspaceState = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] });
  let next = 0;
  const notes: unknown[] = [];
  const dispatch = (action: WorkspaceAction) => {
    state = workspaceReducer(state, action);
  };
  const context = () =>
    fakeBrowseContext({
      workspace: state,
      dispatch,
      newTabId: () => `p${++next}`,
      noteTabMove: (note) => void notes.push(note),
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
    names: () => state.panels.map((panel) => panel.tabs.map((tab) => tab.id)),
    open: (layout: Layout = "dual") =>
      openPage(
        { ...context(), layout },
        { pageId: "organizer.main", title: "Organizer", folder: docs, files: FILES },
      ),
    run: (id: string) => PAGE_TAB_COMMANDS.find((command) => command.id === id)?.run(context()),
  };
}

describe("a plugin's page in a tab", () => {
  it("opens in the inactive panel, each time in a new tab, and is the active one", () => {
    const shell = app();
    shell.open();
    expect(shell.names()).toEqual([
      ["a", "c"],
      ["b", "p1"],
    ]);
    const tab = activeTab(shell.state);
    expect([tab.id, tabName(tab, { roots: [], rootsLabel: "/" }), folderOf(tab)]).toEqual([
      "p1",
      "Organizer",
      docs,
    ]);
    expect(pageData(tab)?.files).toEqual(FILES);
    shell.dispatch({ type: "activateTab", tabId: "a" });
    shell.open();
    expect(shell.names()[1]).toEqual(["b", "p1", "p2"]);
  });

  it("opens behind the tab it came from where one tab is shown", () => {
    const shell = app();
    shell.open("single");
    expect(shell.names()).toEqual([["a", "p1", "c"], ["b"]]);
  });

  it("shows again what it covered when it is closed, not merely the tab beside it", () => {
    const shell = app();
    const defaults = DEFAULT_TAB_DEFAULTS;
    shell.dispatch({ type: "openTab", panel: 1, id: "d", location: null, defaults, background: true });
    shell.open();
    expect(shell.names()[1]).toEqual(["b", "d", "p1"]);
    void shell.run("page.close");
    expect(shell.state.panels.map((panel) => panel.activeTabId)).toEqual(["a", "b"]);
  });

  it("shows what it covered also after a reload when the tab it came from is closed", () => {
    const shell = app();
    const defaults = DEFAULT_TAB_DEFAULTS;
    shell.dispatch({ type: "openTab", panel: 1, id: "d", location: null, defaults, background: true });
    shell.open();
    shell.dispatch({ type: "closeTab", tabId: "a" });
    const stored: unknown = JSON.parse(JSON.stringify(encodeWorkspaceLayout(shell.state, defaults)));
    let id = 0;
    const back = restoreWorkspace(stored, { panels: ["l", "r"], newTabId: () => `n${++id}` })?.workspace;
    if (back === undefined) throw new Error("Nothing was restored");
    const [, right] = back.panels;
    const closed = workspaceReducer(back, { type: "closeTab", tabId: right.activeTabId });
    expect(closed.panels[1].activeTabId).toBe(right.tabs[0]?.id);
  });

  it("says that the panel is full, and opens nothing", () => {
    const shell = app();
    for (let index = 1; index < MAX_TABS_PER_PANEL; index += 1) {
      shell.dispatch({
        type: "openTab",
        panel: 1,
        id: `x${index}`,
        location: null,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      });
    }
    shell.open();
    expect(shell.names()[1]).toHaveLength(MAX_TABS_PER_PANEL);
    expect(shell.notes).toEqual([{ kind: "full", panel: 1 }]);
  });

  it("goes back to the tab it came from and stays; Close closes it unless it is locked", () => {
    const shell = app();
    shell.open();
    void shell.run("page.back");
    expect([activeTab(shell.state).id, shell.names()[1]]).toEqual(["a", ["b", "p1"]]);
    shell.dispatch({ type: "activateTab", tabId: "p1" });
    shell.dispatch({ type: "setLocked", tabId: "p1", locked: true });
    void shell.run("page.close");
    expect([activeTab(shell.state).id, shell.names()[1]]).toEqual(["a", ["b", "p1"]]);
    shell.dispatch({ type: "setLocked", tabId: "p1", locked: false });
    shell.dispatch({ type: "activateTab", tabId: "p1" });
    void shell.run("page.close");
    expect([activeTab(shell.state).id, shell.names()[1]]).toEqual(["a", ["b"]]);
  });

  it("keeps Tab, Escape and F3, which a viewer hands back", () => {
    const shell = app();
    shell.open();
    const keys = pageKeys(activeTab(shell.state), buildKeymap(DEFAULT_DESKTOP_KEYMAP));
    // Forms move on with Tab (owner decision 2026-12-25); Alt+F10 still leads out of the page.
    expect([keys.has("Tab"), keys.has("Shift+Tab"), keys.get("Alt+F10")]).toEqual([
      false,
      false,
      "panel.focusButtons",
    ]);
    expect([keys.has("Escape"), keys.has("F3"), keys.get("F5") !== undefined]).toEqual([false, false, true]);
  });

  it("keeps dropped files with those it has, until it saves a state", () => {
    const shell = app();
    shell.open();
    const names = () =>
      pageData(findTab(shell.state, "p1") ?? activeTab(shell.state))?.files?.map((file) => file.displayName);
    const b = [
      { path: { rootId: "media", segments: ["b.txt"] }, displayName: "b.txt", kind: "file" as const },
    ];
    handFiles(shell.context(), "p1", b);
    expect(names()).toEqual(["a.txt", "b.txt"]);
    savePageState(shell.context(), "p1", "organizer.main", { session: 1 });
    const before = shell.state;
    handFiles(shell.context(), "p1", b);
    handFiles(shell.context(), "a", b);
    expect(shell.state).toBe(before);
  });

  it("has its files until it saves a state, and never in the stored workspace", () => {
    const shell = app();
    shell.open();
    const saved = () => pageData(findTab(shell.state, "p1") ?? activeTab(shell.state));
    savePageState(shell.context(), "p1", "organizer.main", null);
    savePageState(shell.context(), "p1", "another.page", { session: 9 });
    expect(saved()).toMatchObject({ files: FILES, state: null });
    expect(JSON.stringify(encodeWorkspaceLayout(shell.state, DEFAULT_TAB_DEFAULTS))).not.toContain("a.txt");
    savePageState(shell.context(), "p1", "organizer.main", { session: 1 });
    expect(saved()).toMatchObject({ files: null, state: { session: 1 } });

    let next = 0;
    const stored: unknown = JSON.parse(
      JSON.stringify(encodeWorkspaceLayout(shell.state, DEFAULT_TAB_DEFAULTS)),
    );
    const restored = restoreWorkspace(stored, { panels: ["l", "r"], newTabId: () => `n${++next}` });
    const tab = restored?.workspace.panels[1].tabs[1];
    expect(tab === undefined ? undefined : pageData(tab)).toMatchObject({
      pageId: "organizer.main",
      title: "Organizer",
      files: null,
      state: { session: 1 },
    });
  });

  it("starts a copy without the state, which may name what one page alone writes to", () => {
    const shell = app();
    shell.open();
    expect(copiedKind(activeTab(shell.state)).kindData).toMatchObject({ files: FILES, state: null });
    savePageState(shell.context(), "p1", "organizer.main", { session: 1 });
    expect(copiedKind(activeTab(shell.state)).kindData).toMatchObject({ files: null, state: null });
  });
});
