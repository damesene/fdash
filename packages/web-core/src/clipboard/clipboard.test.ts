import type { EntryDto, JobDto, VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/command-registry.ts";
import { DISCARD_JOB_COMMAND, START_JOB_COMMAND } from "../jobs/start-job.ts";
import { entryRows, nameCollator, rootRows, viewEntries } from "../listing/listing-view.ts";
import { workspaceReducer } from "../workspace/workspace.ts";
import {
  createWorkspace,
  DEFAULT_TAB_DEFAULTS,
  type TabLocation,
  type WorkspaceAction,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import { clipboardDrafts, draftChoice, draftToUse } from "./clipboard.ts";
import { CLIPBOARD_COMMANDS, type ClipboardContext } from "./clipboard-commands.ts";

const docs: VfsPathDto = { rootId: "media", segments: ["docs"] };
const out: VfsPathDto = { rootId: "media", segments: ["out"] };
const backup: VfsPathDto = { rootId: "backup", segments: [] };
const a: VfsPathDto = { ...docs, segments: ["docs", "a.txt"] };
const b: VfsPathDto = { ...docs, segments: ["docs", "b.txt"] };

function job(id: string, status: JobDto["status"], createdAt: number, draft?: JobDto["draft"]): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "copy", items: { names: [id], count: 1 } },
    ...(draft === undefined ? {} : { draft }),
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt,
    attempt: 1,
  };
}

const copyDraft = job("c1", "draft", 10, { kind: "transfer", mode: "copy", sources: [a] });
const cutDraft = job("x1", "draft", 20, { kind: "transfer", mode: "cut", sources: [b] });
const running = job("r1", "running", 30);

describe("clipboard model", () => {
  it("lists draft jobs newest first and ignores other jobs", () => {
    expect(clipboardDrafts([copyDraft, running, cutDraft])).toEqual([
      { jobId: "x1", mode: "cut", sources: [b], label: cutDraft.label, createdAt: 20 },
      { jobId: "c1", mode: "copy", sources: [a], label: copyDraft.label, createdAt: 10 },
    ]);
    expect(clipboardDrafts([running])).toEqual([]);
  });

  it("offers New clipboard or Add to existing only for a draft of the same mode", () => {
    const drafts = clipboardDrafts([copyDraft, cutDraft]);
    expect(draftChoice([], "copy")).toEqual({ kind: "new" });
    expect(draftChoice(drafts, "copy")).toEqual({ kind: "choose", existing: drafts[1] });
    expect(draftChoice(clipboardDrafts([copyDraft]), "cut")).toEqual({ kind: "new" });
  });

  it("pastes the named or newest draft, and clears only a named or the only draft", () => {
    const drafts = clipboardDrafts([copyDraft, cutDraft]);
    expect(draftToUse(drafts, "paste")?.jobId).toBe("x1");
    expect(draftToUse(drafts, "paste", "c1")?.jobId).toBe("c1");
    expect(draftToUse(drafts, "paste", "gone")).toBeUndefined();
    expect(draftToUse(drafts, "clear")).toBeUndefined();
    expect(draftToUse(drafts, "clear", "c1")?.jobId).toBe("c1");
    expect(draftToUse(clipboardDrafts([copyDraft]), "clear")?.jobId).toBe("c1");
  });
});

function entry(name: string): EntryDto {
  return {
    path: { ...docs, segments: ["docs", name] },
    displayName: name,
    kind: "file",
    size: 1,
    mtimeMs: 0,
    isHidden: false,
  };
}

function setup(location: TabLocation, jobs: readonly JobDto[]) {
  const registry = new CommandRegistry<ClipboardContext>();
  for (const command of [...CLIPBOARD_COMMANDS, START_JOB_COMMAND, DISCARD_JOB_COMMAND])
    registry.register(command);
  let workspace: WorkspaceState = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  const dispatch = (action: WorkspaceAction) => {
    workspace = workspaceReducer(workspace, action);
  };
  dispatch({ type: "navigate", location });
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  const context = (extra: Partial<ClipboardContext> = {}): ClipboardContext => ({
    workspace,
    dispatch,
    newTabId: () => "t",
    tabDefaults: DEFAULT_TAB_DEFAULTS,
    rowsOf: () =>
      workspace.panels[0].tabs[0]?.location === null
        ? rootRows([])
        : viewEntries(entryRows(["a.txt", "b.txt"].map(entry)), {
            sort: { key: "name", dir: "asc" },
            showHidden: false,
            collator: nameCollator("en"),
          }),
    pageSize: 10,
    mountFile: async () => false,
    downloadFile: () => undefined,
    refresh: async () => true,
    editPath: () => undefined,
    showInfo: () => undefined,
    isWritable: (path) => path.rootId === "media",
    requestAction: () => undefined,
    jobs,
    clipboard: {
      createDraft: record("create"),
      addToDraft: record("add"),
      pasteDraft: record("paste"),
      startDraft: record("start"),
      clearDraft: record("clear"),
      chooseDraft: record("choose"),
    },
    ...extra,
  });
  return { registry, context, dispatch, calls };
}

describe("clipboard commands", () => {
  it("copies and cuts the selection into a new draft when none of that mode exists", async () => {
    const { registry, context, dispatch, calls } = setup(docs, [cutDraft]);
    dispatch({ type: "select", names: ["b.txt", "a.txt"], mode: "replace" });
    await registry.execute("clipboard.copy", context());
    expect(calls).toEqual([["create", "copy", [a, b]]]);
  });

  it("asks New clipboard or Add to existing when a draft of that mode exists", async () => {
    const { registry, context, dispatch, calls } = setup(docs, [copyDraft]);
    dispatch({ type: "setCursor", name: "b.txt" });
    await registry.execute("clipboard.copy", context());
    const [existing] = clipboardDrafts([copyDraft]);
    expect(calls).toEqual([["choose", { mode: "copy", sources: [b], existing }]]);
  });

  it("cuts only where items may be removed", () => {
    const readOnly = setup(backup, []);
    readOnly.dispatch({ type: "setCursor", name: "a.txt" });
    expect(readOnly.registry.isEnabled("clipboard.copy", readOnly.context())).toBe(true);
    expect(readOnly.registry.isEnabled("clipboard.cut", readOnly.context())).toBe(false);
    const overview = setup(null, []);
    expect(overview.registry.isEnabled("clipboard.copy", overview.context())).toBe(false);
  });

  it("pastes the newest or the named draft into the shown folder, only with a draft and where writable", async () => {
    const { registry, context, calls } = setup(out, [copyDraft, cutDraft]);
    await registry.execute("clipboard.paste", context());
    await registry.execute("clipboard.paste", context({ targetJobId: "c1" }));
    expect(calls).toEqual([
      ["paste", "x1", out],
      ["paste", "c1", out],
    ]);
    expect(setup(out, [running]).registry.isEnabled("clipboard.paste", setup(out, [running]).context())).toBe(
      false,
    );
    const readOnly = setup(backup, [copyDraft]);
    expect(readOnly.registry.isEnabled("clipboard.paste", readOnly.context())).toBe(false);
  });

  it("starts any job waiting for Start (its Start button) into the shown folder through startDraft", async () => {
    const unpack = job("u1", "draft", 30, {
      kind: "planTemplate",
      pluginId: "archive-zip",
      pluginVersion: "1.1.0",
      operations: [],
      conflictPolicy: "skip",
    });
    const { registry, context, calls } = setup(out, [copyDraft, cutDraft, unpack, running]);
    expect(registry.isEnabled("job.start", context({ targetJobId: "c1" }))).toBe(true);
    await registry.execute("job.start", context({ targetJobId: "c1" }));
    await registry.execute("job.start", context({ targetJobId: "u1" }));
    expect(calls).toEqual([
      ["start", "c1", out],
      ["start", "u1", out],
    ]);
    // Only a job that has not started, only for a button's job, and only where it can go.
    expect(registry.isEnabled("job.start", context({ targetJobId: "r1" }))).toBe(false);
    expect(registry.isEnabled("job.start", context())).toBe(false);
    const readOnly = setup(backup, [copyDraft]);
    expect(readOnly.registry.isEnabled("job.start", readOnly.context({ targetJobId: "c1" }))).toBe(false);
    // A plugin's waiting job is no clipboard: Ctrl+V pastes the newest clipboard draft.
    expect(clipboardDrafts([unpack, copyDraft]).map((draft) => draft.jobId)).toEqual(["c1"]);
  });

  it("discards the job a Discard button belongs to, of any kind", async () => {
    const unpack = job("u1", "draft", 30, {
      kind: "planTemplate",
      pluginId: "archive-zip",
      pluginVersion: "1.1.0",
      operations: [],
      conflictPolicy: "skip",
    });
    const { registry, context, calls } = setup(out, [copyDraft, unpack, running]);
    await registry.execute("job.discard", context({ targetJobId: "u1" }));
    await registry.execute("job.discard", context({ targetJobId: "c1" }));
    expect(calls).toEqual([
      ["clear", "u1"],
      ["clear", "c1"],
    ]);
    expect(registry.isEnabled("job.discard", context({ targetJobId: "r1" }))).toBe(false);
    expect(registry.isEnabled("job.discard", context())).toBe(false);
  });

  it("clears the named draft, or the only one", async () => {
    const two = setup(out, [copyDraft, cutDraft]);
    expect(two.registry.isEnabled("clipboard.clear", two.context())).toBe(false);
    await two.registry.execute("clipboard.clear", two.context({ targetJobId: "x1" }));
    expect(two.calls).toEqual([["clear", "x1"]]);
    const one = setup(out, [copyDraft]);
    await one.registry.execute("clipboard.clear", one.context());
    expect(one.calls).toEqual([["clear", "c1"]]);
  });
});
