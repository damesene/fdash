import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { entryRows, nameCollator, rootRows, viewEntries, withParentRow } from "../listing/listing-view.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type TabLocation,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { CommandRegistry } from "./command-registry.ts";
import { FILE_COMMANDS, type FileAction, type FileContext, type TargetRequest } from "./file-commands.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const out: VfsPathDto = { rootId: "media", segments: ["out"] };
const backup: VfsPathDto = { rootId: "backup", segments: [] };

function entry(name: string): EntryDto {
  return {
    path: { ...docs, segments: [...docs.segments, name] },
    displayName: name,
    kind: "file",
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  };
}

function setup(left: TabLocation, right: TabLocation) {
  const registry = new CommandRegistry<FileContext>();
  for (const command of FILE_COMMANDS) registry.register(command);
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const dispatch = (action: Parameters<typeof workspaceReducer>[1]) => {
    workspace = workspaceReducer(workspace, action);
  };
  dispatch({ type: "navigate", location: left });
  dispatch({ type: "focusPanel", panel: 1 });
  dispatch({ type: "navigate", location: right });
  dispatch({ type: "focusPanel", panel: 0 });
  const requested: FileAction[] = [];
  const context = (): FileContext => ({
    workspace,
    dispatch,
    newTabId: () => "t",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: (panel) => {
      const location = workspace.panels[panel].tabs[0]?.location ?? null;
      if (location === null) return rootRows([]);
      const view = viewEntries(entryRows(["a.txt", "b.txt", "c.txt"].map(entry)), {
        sort: { key: "name", dir: "asc" },
        showHidden: false,
        collator: nameCollator("en"),
      });
      return withParentRow(view, location);
    },
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    isWritable: (path) => path.rootId === "media" && path.mount === undefined,
    requestAction: (action) => void requested.push(action),
  });
  return { registry, context, dispatch, requested };
}

const item = (name: string) => ({ path: { ...docs, segments: ["docs", name] }, displayName: name });

describe("file commands", () => {
  it("have no target with the cursor on the parent row and nothing marked", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "setCursor", name: ".." });
    for (const id of ["entry.copy", "entry.move", "entry.rename", "entry.delete"]) {
      expect(registry.isEnabled(id, context())).toBe(false);
    }
    // Marked entries are the target wherever the cursor is.
    dispatch({ type: "select", names: ["b.txt"], mode: "replace" });
    await registry.execute("entry.delete", context());
    expect(requested).toEqual([{ kind: "delete", items: [item("b.txt")] }]);
  });

  it("copies the selection, in view order, into the other panel's folder", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "select", names: ["c.txt", "a.txt"], mode: "replace" });
    await registry.execute("entry.copy", context());
    expect(requested).toEqual([
      { kind: "transfer", mode: "copy", items: [item("a.txt"), item("c.txt")], targetDir: out },
    ]);
  });

  it("acts on the marked entries only, never on the cursor's entry outside them (Total Commander)", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "select", names: ["a.txt"], mode: "replace" });
    dispatch({ type: "setCursor", name: "b.txt" });
    await registry.execute("entry.copy", context());
    await registry.execute("entry.rename", context());
    await registry.execute("entry.delete", context());
    expect(requested).toEqual([
      { kind: "transfer", mode: "copy", items: [item("a.txt")], targetDir: out },
      { kind: "rename", item: item("a.txt") },
      { kind: "delete", items: [item("a.txt")] },
    ]);
  });

  it("works on the entry under the cursor without a selection", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "setCursor", name: "b.txt" });
    await registry.execute("entry.move", context());
    await registry.execute("entry.rename", context());
    await registry.execute("entry.delete", context());
    expect(requested).toEqual([
      { kind: "transfer", mode: "move", items: [item("b.txt")], targetDir: out },
      { kind: "rename", item: item("b.txt") },
      { kind: "delete", items: [item("b.txt")] },
    ]);
  });

  it("works on the cursor entry alone with the menu scope cursor, despite a selection", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "select", names: ["a.txt"], mode: "replace" });
    dispatch({ type: "setCursor", name: "c.txt" });
    await registry.execute("entry.delete", { ...context(), menuScope: "cursor" });
    await registry.execute("entry.delete", context());
    expect(requested).toEqual([
      { kind: "delete", items: [item("c.txt")] },
      { kind: "delete", items: [item("a.txt")] },
    ]);
  });

  it("is disabled where nothing can be written or nothing is chosen", () => {
    const toReadOnly = setup(docs, backup);
    toReadOnly.dispatch({ type: "setCursor", name: "a.txt" });
    expect(toReadOnly.registry.isEnabled("entry.copy", toReadOnly.context())).toBe(false);
    expect(toReadOnly.registry.isEnabled("entry.delete", toReadOnly.context())).toBe(true);

    const fromReadOnly = setup(backup, docs);
    fromReadOnly.dispatch({ type: "setCursor", name: "a.txt" });
    expect(fromReadOnly.registry.isEnabled("entry.copy", fromReadOnly.context())).toBe(true);
    for (const id of ["entry.move", "entry.rename", "entry.delete", "folder.create", "file.upload"]) {
      expect(fromReadOnly.registry.isEnabled(id, fromReadOnly.context())).toBe(false);
    }

    const overview = setup(null, docs);
    for (const id of ["entry.copy", "entry.delete", "folder.create", "file.upload"]) {
      expect(overview.registry.isEnabled(id, overview.context())).toBe(false);
    }
    const selectedTwo = setup(docs, out);
    selectedTwo.dispatch({ type: "select", names: ["a.txt", "b.txt"], mode: "replace" });
    expect(selectedTwo.registry.isEnabled("entry.rename", selectedTwo.context())).toBe(false);
  });

  it("creates folders and uploads into the active panel's folder", async () => {
    const { registry, context, requested } = setup(docs, out);
    await registry.execute("folder.create", context());
    await registry.execute("file.upload", context());
    expect(requested).toEqual([
      { kind: "mkdir", parent: docs },
      { kind: "upload", dir: docs },
    ]);
  });

  it("does not copy or move into the folder the items are in", () => {
    const same = setup(docs, docs);
    same.dispatch({ type: "setCursor", name: "a.txt" });
    expect(same.registry.isEnabled("entry.copy", same.context())).toBe(false);
    expect(same.registry.isEnabled("entry.move", same.context())).toBe(false);
    expect(same.registry.isEnabled("entry.rename", same.context())).toBe(true);
  });

  it("starts no second upload while one runs", () => {
    const { registry, context } = setup(docs, out);
    expect(registry.isEnabled("file.upload", { ...context(), uploading: true })).toBe(false);
    expect(registry.isEnabled("file.upload", { ...context(), uploading: false })).toBe(true);
  });

  it("asks for the target in the single layout instead of guessing the hidden panel", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "setCursor", name: "a.txt" });
    const asked: TargetRequest[] = [];
    const single = (): FileContext => ({
      ...context(),
      layout: "single",
      askTarget: (r) => void asked.push(r),
    });
    await registry.execute("entry.copy", single());
    await registry.execute("entry.move", single());
    expect(requested).toEqual([]);
    expect(asked).toEqual([
      { mode: "copy", items: [item("a.txt")] },
      { mode: "move", items: [item("a.txt")] },
    ]);
    // Without a folder picker, a target that must be asked for disables the command.
    expect(registry.isEnabled("entry.copy", { ...context(), layout: "single" })).toBe(false);
    expect(registry.isEnabled("entry.copy", { ...context(), layout: "dual" })).toBe(true);
  });

  it("asks when the other panel shows the roots overview", async () => {
    const { registry, context, dispatch } = setup(docs, null);
    dispatch({ type: "setCursor", name: "a.txt" });
    expect(registry.isEnabled("entry.copy", context())).toBe(false);
    const asked: TargetRequest[] = [];
    await registry.execute("entry.copy", { ...context(), askTarget: (r) => void asked.push(r) });
    expect(asked).toEqual([{ mode: "copy", items: [item("a.txt")] }]);
  });

  it("edits a rename inline on fine input, on the one target, and moves the cursor to it", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "select", names: ["c.txt"], mode: "replace" });
    dispatch({ type: "setCursor", name: "a.txt" });
    const tabId = context().workspace.panels[0].tabs[0]?.id ?? "";
    await registry.execute("entry.rename", { ...context(), input: "fine" });
    expect(requested).toEqual([
      { kind: "rename", item: item("c.txt"), inline: { panel: 0, tabId, name: "c.txt", folder: false } },
    ]);
    expect(context().workspace.panels[0].tabs[0]?.cursor).toBe("c.txt");
  });

  it("edits a rename in the dialog on coarse input", async () => {
    const { registry, context, dispatch, requested } = setup(docs, out);
    dispatch({ type: "setCursor", name: "b.txt" });
    await registry.execute("entry.rename", { ...context(), input: "coarse" });
    expect(requested).toEqual([{ kind: "rename", item: item("b.txt") }]);
  });
});
