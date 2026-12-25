import { MAX_TABS_PER_PANEL } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { MemoryNavigationHistory } from "../testing/memory-navigation-history.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  activeTab,
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { addressOf } from "./folder-address.ts";
import { decodeHistoryEntry, encodeHistoryEntry } from "./history-entry.ts";
import { type AddressResolution, NavigationController } from "./navigation-controller.ts";

const work = { rootId: "work", segments: [] };
const src = { rootId: "work", segments: ["src"] };
const lib = { rootId: "work", segments: ["src", "lib"] };
const media = { rootId: "media", segments: [] };

/** The workspace store as the app has it: state changed only through the reducer. */
function store(initial: WorkspaceState = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] })) {
  let state = initial;
  let nextId = 0;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    dispatch(action: WorkspaceAction) {
      const next = workspaceReducer(state, action);
      if (next === state) return;
      state = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    newTabId: () => {
      nextId += 1;
      return `new-${nextId}`;
    },
    tabDefaults: DEFAULT_TAB_DEFAULTS,
  };
}

function setup(
  options: {
    history?: MemoryNavigationHistory;
    resolve?: (text: string) => Promise<AddressResolution>;
    workspace?: ReturnType<typeof store>;
  } = {},
) {
  const history = options.history ?? new MemoryNavigationHistory();
  const workspace = options.workspace ?? store();
  const unresolved: unknown[] = [];
  const notes: unknown[] = [];
  const controller = new NavigationController({
    history,
    workspace,
    resolve: options.resolve ?? (() => Promise.resolve({ ok: false, error: "unexpected" })),
  });
  const stop = controller.start(
    (error) => unresolved.push(error),
    () => undefined,
    (note) => notes.push(note),
  );
  const go = (location: TabLocation) => workspace.dispatch({ type: "navigate", location });
  const shownTab = () => activeTab(workspace.getState());
  const shown = () => folderIn(shownTab());
  /** Entries of the history: their addresses, `*` marking the current one. */
  const addresses = () => {
    const { entries, index } = history.snapshot();
    return entries.map((entry, at) => (at === index ? `*${entry.address}` : entry.address));
  };
  return { history, workspace, controller, stop, unresolved, notes, go, shown, shownTab, addresses };
}

describe("the navigation timeline", () => {
  it("adds an entry for every folder change and names the active folder in the address", () => {
    const app = setup();
    app.go(work);
    app.go(src);
    app.go(lib);
    expect(app.addresses()).toEqual(["/", "/?path=/work", "/?path=/work/src", "*/?path=/work/src/lib"]);
  });

  it("goes back twice and forward once through the folders, mirroring the tab's own history", () => {
    const app = setup();
    app.go(work);
    app.go(src);
    app.go(lib);
    app.history.back();
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toEqual(work);
    // Back to a parent puts the cursor on the folder left.
    expect(app.shown().cursor).toBe("src");
    app.history.forward();
    app.history.settle();
    expect(app.shown().location).toEqual(src);
    expect(app.shown().history).toEqual({ back: [null, work], forward: [lib] });
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src", "/?path=/work/src/lib"]);
  });

  it("adds no entry when tabs or panels switch, but the address follows the active tab", () => {
    const app = setup();
    app.go(work);
    app.workspace.dispatch({ type: "focusPanel", panel: 1 });
    expect(app.addresses()).toEqual(["/", "*/"]);
    app.go(media);
    app.workspace.dispatch({ type: "focusPanel", panel: 0 });
    expect(app.addresses()).toEqual(["/", "/", "*/?path=/work"]);
  });

  it("returns the tab of the change undone to its folder and activates it", () => {
    const app = setup();
    app.go(work);
    app.workspace.dispatch({ type: "focusPanel", panel: 1 });
    app.go(media);
    app.workspace.dispatch({ type: "focusPanel", panel: 0 });
    app.go(src);
    app.history.back();
    app.history.settle();
    expect(app.workspace.getState().activePanel).toBe(0);
    expect(app.shown().location).toEqual(work);
    app.history.back();
    app.history.settle();
    // The right panel's change is undone next: it becomes active, back on the roots overview.
    expect(app.workspace.getState().activePanel).toBe(1);
    expect(app.shown().location).toBeNull();
    expect(folderIn(activeTab(app.workspace.getState(), 0)).location).toEqual(work);
    expect(app.history.current().address).toBe("/");
    app.history.forward();
    app.history.settle();
    expect(app.shown().location).toEqual(media);
    expect(app.history.current().address).toBe("/?path=/media");
  });

  it("opens the folder of a change whose tab was closed in the active tab", () => {
    const app = setup();
    app.workspace.dispatch({
      type: "openTab",
      panel: 0,
      id: "c",
      location: null,
      defaults: DEFAULT_TAB_DEFAULTS,
    });
    app.go(work);
    app.go(src);
    app.workspace.dispatch({ type: "closeTab", tabId: "c" });
    expect(app.shownTab().id).toBe("a");
    app.history.back();
    app.history.settle();
    expect(app.shownTab().id).toBe("a");
    expect(app.shown().location).toEqual(work);
    // Replaying adds no entry: Forward still has the change.
    app.history.forward();
    app.history.settle();
    expect(app.shown().location).toEqual(src);
  });

  it("records Alt+Left and Alt+Right (the tab's own back and forward) like any folder change", () => {
    const app = setup();
    app.go(work);
    app.go(src);
    app.workspace.dispatch({ type: "back" });
    expect(app.addresses()).toEqual(["/", "/?path=/work", "/?path=/work/src", "*/?path=/work"]);
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toEqual(src);
    expect(app.shown().history.forward).toEqual([]);
  });
});

describe("a locked tab in a full panel", () => {
  /** The left panel full, its active tab locked. */
  function lockFull(workspace: ReturnType<typeof store>) {
    for (let count = 1; count < MAX_TABS_PER_PANEL; count += 1)
      workspace.dispatch({
        type: "openTab",
        panel: 0,
        id: `x${count}`,
        location: media,
        defaults: DEFAULT_TAB_DEFAULTS,
        background: true,
      });
    workspace.dispatch({ type: "setLocked", tabId: activeTab(workspace.getState()).id, locked: true });
  }

  it("says that the folder of the loaded address found no place", () => {
    const history = new MemoryNavigationHistory();
    history.replace(addressOf(src), encodeHistoryEntry({ index: 0, shown: src }));
    const workspace = store();
    lockFull(workspace);
    const app = setup({ history, workspace });
    expect(app.notes).toEqual([{ kind: "full", panel: 0 }]);
    expect(app.shown().location).toBeNull();
  });

  it("says that Back out of it found no place", () => {
    const app = setup();
    app.go(work);
    app.go(src);
    lockFull(app.workspace);
    expect(app.notes).toEqual([]);
    app.history.back();
    app.history.settle();
    expect(app.notes).toEqual([{ kind: "full", panel: 0 }]);
    expect(app.shown().location).toEqual(src);
    expect(app.workspace.getState().panels[0].tabs).toHaveLength(MAX_TABS_PER_PANEL);
  });
});

describe("back entries", () => {
  it("lets Back end selection mode first, then change folders, without a double step", () => {
    const app = setup();
    app.go(work);
    app.go(src);
    const used: string[] = [];
    app.controller.pushBackEntry(() => used.push("selection"));
    expect(app.addresses()).toEqual(["/", "/?path=/work", "/?path=/work/src", "*/?path=/work/src"]);
    app.history.back();
    app.history.settle();
    expect(used).toEqual(["selection"]);
    expect(app.shown().location).toEqual(src);
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toEqual(work);
  });

  it("removes a back entry no longer wanted without running it, leaving no stray entry", () => {
    const app = setup();
    app.go(work);
    const used: string[] = [];
    const remove = app.controller.pushBackEntry(() => used.push("dialog"));
    remove();
    app.history.settle();
    // Like any entry gone back over, it stays forward of the current one, and Forward skips it.
    expect(app.addresses()).toEqual(["/", "*/?path=/work", "/?path=/work"]);
    app.history.forward();
    app.history.settle();
    expect(app.history.snapshot().index).toBe(1);
    remove();
    app.history.back();
    app.history.settle();
    expect(used).toEqual([]);
    expect(app.shown().location).toBeNull();
  });

  it("does nothing when an entry that was used is removed", () => {
    const app = setup();
    app.go(work);
    let used = 0;
    const remove = app.controller.pushBackEntry(() => {
      used += 1;
    });
    app.history.back();
    app.history.settle();
    remove();
    app.history.settle();
    expect(used).toBe(1);
    expect(app.shown().location).toEqual(work);
  });

  it("turns the back entry into the folder change when a folder opens during selection mode", () => {
    const app = setup();
    app.go(work);
    const remove = app.controller.pushBackEntry(() => undefined);
    app.go(src);
    remove();
    app.history.settle();
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src"]);
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toEqual(work);
  });

  it("waits for a removal to arrive before writing the next entry", () => {
    const app = setup();
    app.go(work);
    const remove = app.controller.pushBackEntry(() => undefined);
    remove();
    // The folder opens before the browser reported going back over the removed entry.
    app.go(src);
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work"]);
    app.history.settle();
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src"]);
  });

  it("skips an older back entry removed under a newer one, in both directions", () => {
    const app = setup();
    app.go(work);
    const removeSelection = app.controller.pushBackEntry(() => undefined);
    const dialog: string[] = [];
    app.controller.pushBackEntry(() => dialog.push("closed"));
    removeSelection();
    app.history.back();
    app.history.settle();
    expect(dialog).toEqual(["closed"]);
    // The removed selection entry is passed over: one Back is one folder.
    expect(app.history.snapshot().index).toBe(1);
    expect(app.shown().location).toEqual(work);
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toBeNull();
    app.history.forward();
    app.history.settle();
    expect(app.shown().location).toEqual(work);
    app.history.forward();
    app.history.settle();
    expect(app.history.snapshot().index).toBe(1);
  });
});

describe("loading an address", () => {
  it("opens the folder of a shared link in the active panel through the core", async () => {
    const history = new MemoryNavigationHistory({ entries: [{ address: "/?path=/work/src", state: null }] });
    const asked: string[] = [];
    const app = setup({
      history,
      resolve: (text) => {
        asked.push(text);
        return Promise.resolve({ ok: true, location: src });
      },
    });
    // The address stays while the core answers.
    expect(history.current().address).toBe("/?path=/work/src");
    await Promise.resolve();
    expect(asked).toEqual(["/work/src"]);
    expect(app.shown().location).toEqual(src);
    expect(app.addresses()).toEqual(["*/?path=/work/src"]);
    expect(decodeHistoryEntry(history.current().state)).toEqual({ index: 0, shown: src });
  });

  it("drops the deeper crumbs of the restored trail when a loaded address opens a folder on it", async () => {
    // The device restored a tab in `src` that came back up from `lib`: `lib` is still on the trail.
    const restored = [
      { type: "navigate", location: lib },
      { type: "navigate", location: src },
    ].reduce<WorkspaceState>(
      (state, action) => workspaceReducer(state, action as WorkspaceAction),
      createWorkspace({ panels: ["l", "r"], tabs: ["x", "y"] }),
    );
    expect(folderIn(activeTab(restored)).trail).toEqual(lib);
    const history = new MemoryNavigationHistory({ entries: [{ address: "/?path=/work", state: null }] });
    const app = setup({
      history,
      workspace: store(restored),
      resolve: () => Promise.resolve({ ok: true, location: work }),
    });
    await Promise.resolve();
    expect(app.shown()).toMatchObject({ location: work, trail: work });
  });

  it("reopens the folder after a reload without asking the core, and Back still works", () => {
    const first = setup();
    first.go(work);
    first.go(src);
    first.stop();
    const history = first.history.reload("load-2");
    const app = setup({ history });
    expect(app.shown().location).toEqual(src);
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src"]);
    // The tabs of the earlier load are gone: Back replays the change in the active tab.
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toEqual(work);
    app.go(lib);
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src/lib"]);
  });

  it("starts from a workspace restored after a reload without entries or a copy of a locked tab", () => {
    const first = setup();
    first.go(work);
    first.go(src);
    first.stop();
    const history = first.history.reload("load-2");
    // The workspace as the device stored it: the active tab shows the address's folder, locked.
    const restored = workspaceReducer(
      workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["x", "y"] }), {
        type: "navigate",
        location: src,
      }),
      { type: "setLocked", tabId: "x", locked: true },
    );
    const app = setup({ history, workspace: store(restored) });
    expect(app.workspace.getState()).toBe(restored);
    expect(app.addresses()).toEqual(["/", "/?path=/work", "*/?path=/work/src"]);
  });

  it("keeps the restored folder at the bare address and opens the roots overview for ?path=/", () => {
    const restored = workspaceReducer(createWorkspace({ panels: ["l", "r"], tabs: ["x", "y"] }), {
      type: "navigate",
      location: src,
    });
    const bare = setup({
      history: new MemoryNavigationHistory({ entries: [{ address: "/", state: null }] }),
      workspace: store(restored),
    });
    expect(bare.shown().location).toEqual(src);
    expect(bare.addresses()).toEqual(["*/?path=/work/src"]);
    const roots = setup({
      history: new MemoryNavigationHistory({ entries: [{ address: "/?path=/", state: null }] }),
      workspace: store(restored),
    });
    expect(roots.shown().location).toBeNull();
    expect(roots.addresses()).toEqual(["*/"]);
  });

  it("shows the roots overview and reports why when the folder cannot be opened", async () => {
    const history = new MemoryNavigationHistory({ entries: [{ address: "/?path=/work/gone", state: null }] });
    const app = setup({ history, resolve: () => Promise.resolve({ ok: false, error: "NOT_FOUND" }) });
    await Promise.resolve();
    expect(app.unresolved).toEqual(["NOT_FOUND"]);
    expect(app.shown().location).toBeNull();
    expect(app.addresses()).toEqual(["*/"]);
  });

  it("follows the folder again after the core's answer failed (M4-21)", async () => {
    const history = new MemoryNavigationHistory({ entries: [{ address: "/?path=/work/src", state: null }] });
    const app = setup({ history, resolve: () => Promise.reject(new Error("offline")) });
    await Promise.resolve();
    await Promise.resolve();
    expect(app.unresolved).toHaveLength(1);
    app.go(media);
    expect(app.history.current().address).toBe(addressOf(media));
  });

  it("names the roots overview / when the app opens at another address", () => {
    const app = setup({ history: new MemoryNavigationHistory({ entries: [{ address: "/", state: null }] }) });
    expect(app.addresses()).toEqual(["*/"]);
  });

  it("lets a folder the user opened while the core answered win", async () => {
    const history = new MemoryNavigationHistory({ entries: [{ address: "/?path=/work/src", state: null }] });
    const app = setup({ history, resolve: () => Promise.resolve({ ok: true, location: src }) });
    app.go(media);
    await Promise.resolve();
    expect(app.shown().location).toEqual(media);
    expect(app.history.current().address).toBe(addressOf(media));
  });

  it("keeps foreign state it does not understand out of the timeline", () => {
    const history = new MemoryNavigationHistory({
      entries: [{ address: "/", state: encodeHistoryEntry({ index: 0 }) }],
    });
    const app = setup({ history });
    app.go(work);
    history.replace("/?path=/work", { other: true });
    app.history.back();
    app.history.settle();
    expect(app.shown().location).toBeNull();
  });
});
