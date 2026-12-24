import type { JobDto, JobLabelDto } from "@fdash-app/contracts";
import { ENABLED_MODULES } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { jobCardItem, jobsModel, jobsSections } from "./job-items.ts";
import { jobsBarModel } from "./jobs-bar-model.ts";

const { t } = createI18n();

const COPY_A: JobLabelDto = {
  kind: "copy",
  items: { names: ["a.txt"], count: 1 },
  target: { rootId: "work", segments: ["dst"] },
};
/** A module's detail of each row, `@<created>`, so a row's second line shows where details go. */
const at = (job: JobDto) => [`@${job.createdAt}`];
const plugin = (title: string): JobLabelDto => ({ kind: "plugin", pluginId: "p", title });

/** The glyph an enabled module's job action puts at the start of the job's tile, if any (Retry). */
function moduleLead(target: JobDto, label: string) {
  const action = ENABLED_MODULES.jobActions.find((candidate) => candidate.lead?.applies?.(target) === true);
  if (action?.lead === undefined) return {};
  const { icon, tone } = action.lead;
  return { lead: { id: action.commandId, label: t(action.labelKey, { label }), icon, tone } };
}

function job(status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id: "j",
    kind: "plan",
    status,
    label: COPY_A,
    progress: { phase: "working", bytesDone: 1, bytesTotal: 4, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

describe("job items", () => {
  it("make an outcome card with the actions that apply, named after the job", () => {
    const card = jobCardItem(t, job("succeeded"), (commandId) => commandId === "job.dismissCard");
    expect(card).toMatchObject({ status: "Done", failed: false, showProgress: false });
    expect(card.actions).toEqual([
      { id: "job.dismissCard", text: "Dismiss", label: 'Dismiss Copy "a.txt" to /work/dst' },
    ]);
  });

  it("draw a failed job's card as an error with its reason, the modules' card actions, then Dismiss", () => {
    const failed = job("failed", { error: { code: "NO_SPACE", message: "x" } });
    const cardActions = ENABLED_MODULES.jobActions.filter((action) => action.card === true);
    const card = jobCardItem(t, failed, (commandId) =>
      [...cardActions.map((action) => action.commandId), "job.dismissCard"].includes(commandId),
    );
    expect(card).toMatchObject({
      status: "Failed: There is not enough space.",
      failed: true,
      showProgress: false,
    });
    expect(card.actions.map((action) => action.label)).toEqual([
      ...cardActions.map((action) => t(action.labelKey, { label: 'Copy "a.txt" to /work/dst' })),
      'Dismiss Copy "a.txt" to /work/dst',
    ]);
  });

  it("list the drafts first as not started, with a Start icon button (disabled where it cannot go) and an X", () => {
    const source = (name: string) => ({ rootId: "work", segments: ["src", name] });
    const copy = job("draft", {
      id: "d1",
      createdAt: 2,
      label: { kind: "copy", items: { names: ["a.txt", "b.txt"], count: 3 } },
      draft: { kind: "transfer", mode: "copy", sources: [source("a.txt"), source("b.txt"), source("c.txt")] },
    });
    const cut = job("draft", {
      id: "d2",
      createdAt: 3,
      label: { kind: "move", items: { names: ["Alien.mkv"], count: 1 } },
      draft: { kind: "transfer", mode: "cut", sources: [source("Alien.mkv")] },
    });
    const running = job("running", { id: "r", startedAt: 4 });
    const corner = {
      open: false,
      pinned: false,
      panelId: "p",
      summary: { active: 1, queued: 0, waiting: 2, failed: 0 },
      cards: { drafts: [], cards: [], more: 0 },
      lingering: new Set<string>(),
      focusJobId: undefined,
      focusedRow: undefined,
      focusRow: () => undefined,
      toggle: () => undefined,
      openList: () => undefined,
      show: () => undefined,
      togglePin: () => undefined,
      dismiss: () => undefined,
    };
    const model = jobsModel(
      t,
      corner,
      [running, copy, cut],
      () => undefined,
      (commandId, jobId) => (commandId === "job.start" ? jobId === "d2" : commandId === "job.cancel"),
      at,
    );
    const [pending, finished] = model.sections;
    expect(pending?.title).toBe("Pending");
    expect(finished).toEqual({ title: "Finished", items: [] });
    // A row shows the short label; its second line starts with the long one when that says more.
    expect(pending?.items.map((item) => [item.text, item.detail])).toEqual([
      ["Move · Alien.mkv", "Not started · @3"],
      ["Copy · 3 items", "Not started · @2"],
      ["Copy · a.txt", 'Copy "a.txt" to /work/dst · Running, 25 % · @1'],
    ]);
    expect(pending?.items[2]?.label).toBe('Copy "a.txt" to /work/dst');
    // A row looks like its chip: the same glyphs, but its label is text, not a details button.
    expect(pending?.items[0]).toEqual({
      id: "d2",
      text: "Move · Alien.mkv",
      label: "Move · Alien.mkv",
      tone: "waiting",
      lead: { id: "job.start", label: "Start Move · Alien.mkv here", icon: "start", tone: "primary" },
      end: { id: "job.discard", label: "Discard Move · Alien.mkv", disabled: true },
      detail: "Not started · @3",
      actions: [],
    });
    expect(pending?.items[1]?.lead?.disabled).toBe(true);
    expect(model.bar?.items[2]).toMatchObject({ id: "r", details: { id: "job.showDetails" } });
    expect(pending?.items[2]?.details).toBeUndefined();
  });

  it("list finished jobs after the pending ones, done full and checked, with Report and Remove", () => {
    const report = job("succeeded", {
      id: "rep",
      createdAt: 5,
      label: plugin("Checksums"),
      kind: "pluginTask",
      result: { report: { rows: 3 } },
      startedAt: 6,
      finishedAt: 7,
    });
    const failed = job("failed", {
      id: "f",
      createdAt: 2,
      startedAt: 8,
      finishedAt: 9,
      error: { code: "NO_SPACE", message: "x" },
    });
    // Cancelled before it started: it ended all the same.
    const cancelled = job("cancelled", { id: "c", createdAt: 3, finishedAt: 10, label: plugin("Pack c") });
    const sections = jobsSections(
      t,
      [report, failed, cancelled],
      (commandId) => commandId !== "job.reviewPlan",
      at,
    );
    expect(sections.map((section) => section.items.map((item) => item.id))).toEqual([["f"], ["rep", "c"]]);
    expect(sections[0]?.items[0]).toMatchObject({
      tone: "failed",
      ...moduleLead(failed, 'Copy "a.txt" to /work/dst'),
      end: { id: "job.remove" },
      detail: 'Copy "a.txt" to /work/dst · Failed: There is not enough space. · @2',
    });
    expect(sections[1]?.items[0]).toMatchObject({
      tone: "plain",
      marker: "done",
      progress: { label: "Progress of Checksums", fraction: 1 },
      end: { id: "job.remove", label: "Remove Checksums" },
      detail: "Done · @5",
      actions: [{ id: "job.showReport", text: "Report", label: "Report Checksums" }],
    });
    expect(sections[1]?.items[1]).toMatchObject({
      tone: "muted",
      marker: "cancelled",
      detail: "Cancelled · @3",
    });
  });

  it("draw a done job that skipped items unlike a full success, with its warnings in the row", () => {
    const partly = job("succeeded", {
      result: { itemsSkipped: 5, warnings: ["w1", "w2", "w3", "w4"] },
    });
    const [, finished] = jobsSections(t, [partly], () => true, at);
    expect(finished?.items[0]).toMatchObject({
      tone: "partial",
      marker: "partial",
      progress: { fraction: 1 },
      detail: 'Copy "a.txt" to /work/dst · Done, 5 skipped · @1',
      warnings: ["w1", "w2", "w3", "and 1 more warning"],
    });
    // The row says it in its detail, the chip beside its label and in its button's name.
    expect(finished?.items[0]?.note).toBeUndefined();
    expect(jobsBarModel(t, [partly], new Set(["j"]), () => true)?.items[0]).toMatchObject({
      tone: "partial",
      marker: "partial",
      note: "5 skipped",
      details: { label: 'Copy "a.txt" to /work/dst: Done, 5 skipped' },
    });
  });

  it("say what a failed or cancelled job skipped before it stopped, in its own look", () => {
    const result = { itemsSkipped: 2 };
    const failed = job("failed", { id: "f", result, error: { code: "NO_SPACE", message: "x" } });
    const cancelled = job("cancelled", { id: "c", result });
    const [pending, finished] = jobsSections(t, [failed, cancelled], () => true, at);
    expect(pending?.items[0]).toMatchObject({
      tone: "failed",
      detail: 'Copy "a.txt" to /work/dst · Failed: There is not enough space. · 2 skipped · @1',
    });
    expect(finished?.items[0]).toMatchObject({
      tone: "muted",
      detail: 'Copy "a.txt" to /work/dst · Cancelled · 2 skipped · @1',
    });
  });

  it("put the item being worked on and the counts on a running row's second line", () => {
    const running = job("running", {
      progress: {
        phase: "working",
        bytesDone: 1,
        bytesTotal: 4,
        itemsDone: 2,
        itemsTotal: 5,
        currentItem: { rootId: "work", segments: ["src", "b.txt"] },
      },
    });
    const [pending] = jobsSections(t, [running], () => true, at);
    // What modules add comes after the state, before the item worked on and the counts.
    expect(pending?.items[0]?.detail).toBe(
      'Copy "a.txt" to /work/dst · Running, 25 % · @1 · b.txt · 2 of 5 items',
    );
  });

  it("draw the jobs bar's chips newest first, with their glyph buttons named after the job", () => {
    const draft = job("draft", {
      id: "d",
      createdAt: 3,
      label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
      draft: { kind: "transfer", mode: "copy", sources: [{ rootId: "work", segments: ["a.txt"] }] },
    });
    const failed = job("interrupted", { id: "f", createdAt: 2, label: plugin("Pack c") });
    const running = job("running", { id: "r", createdAt: 1 });
    const corner = {
      open: true,
      pinned: false,
      panelId: "list",
      summary: { active: 1, queued: 0, waiting: 1, failed: 1, percent: 25 },
      cards: { drafts: [], cards: [], more: 0 },
      lingering: new Set<string>(),
      focusJobId: "f",
      focusedRow: undefined,
      focusRow: () => undefined,
      toggle: () => undefined,
      openList: () => undefined,
      show: () => undefined,
      togglePin: () => undefined,
      dismiss: () => undefined,
    };
    const model = jobsModel(
      t,
      corner,
      [running, failed, draft],
      () => undefined,
      (id) => id !== "job.start",
      at,
    );
    expect(model.focusJobId).toBe("f");
    expect(model.bar?.label).toBe("Pending jobs");
    expect(model.all).toEqual({
      long: { text: "All jobs", label: "All jobs (1 running, 1 waiting to start, 1 failed)" },
      short: { text: "Jobs", label: "Jobs (1 running, 1 waiting to start, 1 failed)" },
      badges: [
        { count: 2, tone: "default" },
        { count: 1, tone: "danger" },
      ],
      expanded: true,
      controls: "list",
    });
    expect(model.bar?.items).toEqual([
      {
        id: "d",
        text: "Copy · a.txt",
        label: "Copy · a.txt",
        tone: "waiting",
        lead: {
          id: "job.start",
          label: "Start Copy · a.txt here",
          disabled: true,
          icon: "start",
          tone: "primary",
        },
        end: { id: "job.discard", label: "Discard Copy · a.txt" },
        details: { id: "job.showDetails", label: "Copy · a.txt: Not started" },
      },
      {
        id: "f",
        text: "Pack c",
        label: "Pack c",
        tone: "failed",
        ...moduleLead(failed, "Pack c"),
        end: { id: "job.remove", label: "Remove Pack c" },
        details: { id: "job.showDetails", label: "Pack c: Interrupted" },
      },
      {
        id: "r",
        text: "Copy · a.txt",
        label: 'Copy "a.txt" to /work/dst',
        tone: "plain",
        end: { id: "job.cancel", label: 'Cancel Copy "a.txt" to /work/dst' },
        details: { id: "job.showDetails", label: 'Copy "a.txt" to /work/dst: Running, 25 %' },
        progress: { label: 'Progress of Copy "a.txt" to /work/dst', fraction: 0.25 },
      },
    ]);
    const idle = jobsModel(
      t,
      corner,
      [job("succeeded")],
      () => undefined,
      () => true,
      at,
    );
    expect(idle.bar).toBeNull();
    // The jobs button stays in the status line without anything pending.
    expect(idle.all.long.text).toBe("All jobs");
    const lingering = jobsModel(
      t,
      { ...corner, lingering: new Set(["j"]) },
      [job("succeeded")],
      () => undefined,
      () => true,
      at,
    );
    expect(lingering.bar?.items).toEqual([
      {
        id: "j",
        text: "Copy · a.txt",
        label: 'Copy "a.txt" to /work/dst',
        tone: "plain",
        marker: "done",
        end: { id: "job.remove", label: 'Remove Copy "a.txt" to /work/dst' },
        details: { id: "job.showDetails", label: 'Copy "a.txt" to /work/dst: Done' },
        progress: { label: 'Progress of Copy "a.txt" to /work/dst', fraction: 1 },
      },
    ]);
  });
});
