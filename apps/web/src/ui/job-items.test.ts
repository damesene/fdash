import type { JobDto, JobLabelDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { jobCardItem, jobsModel, jobsSections } from "./job-items.ts";

const { t } = createI18n();

const COPY_A: JobLabelDto = {
  kind: "copy",
  items: { names: ["a.txt"], count: 1 },
  target: { rootId: "work", segments: ["dst"] },
};
const plugin = (title: string): JobLabelDto => ({ kind: "plugin", pluginId: "p", title });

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
      { id: "job.dismissCard", label: "Dismiss", name: 'Dismiss Copy "a.txt" to /work/dst' },
    ]);
  });

  it("draw a failed job's card as an error with its reason, Retry and Dismiss", () => {
    const failed = job("failed", { error: { code: "NO_SPACE", message: "x" } });
    const card = jobCardItem(t, failed, (commandId) => ["job.retry", "job.dismissCard"].includes(commandId));
    expect(card).toMatchObject({
      status: "Failed: There is not enough space.",
      failed: true,
      showProgress: false,
    });
    expect(card.actions.map((action) => action.name)).toEqual([
      'Retry Copy "a.txt" to /work/dst',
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
    const running = job("running", { id: "r" });
    const corner = {
      open: false,
      pinned: false,
      panelId: "p",
      summary: { active: 1, queued: 0, waiting: 2, failed: 0 },
      cards: { drafts: [], cards: [], more: 0 },
      lingering: new Set<string>(),
      focusJobId: undefined,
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
    );
    const [pending, finished] = model.sections;
    expect(pending?.title).toBe("Pending");
    expect(finished).toEqual({ title: "Finished", items: [] });
    // A row shows the short label; its second line starts with the long one when that says more.
    expect(pending?.items.map((item) => [item.label, item.detail])).toEqual([
      ["Move · Alien.mkv", "Not started"],
      ["Copy · 3 items", "Not started"],
      ["Copy · a.txt", 'Copy "a.txt" to /work/dst · Running, 25 %'],
    ]);
    expect(pending?.items[2]?.name).toBe('Copy "a.txt" to /work/dst');
    // A row looks like its chip: the same glyphs, but its label is text, not a details button.
    expect(pending?.items[0]).toEqual({
      id: "d2",
      label: "Move · Alien.mkv",
      name: "Move · Alien.mkv",
      tone: "waiting",
      lead: { commandId: "job.start", name: "Start Move · Alien.mkv here", icon: "start" },
      end: { commandId: "job.discard", name: "Discard Move · Alien.mkv", disabled: true },
      detail: "Not started",
      actions: [],
    });
    expect(pending?.items[1]?.lead?.disabled).toBe(true);
    expect(model.bar?.items[2]).toMatchObject({ id: "r", details: { commandId: "job.showDetails" } });
    expect(pending?.items[2]?.details).toBeUndefined();
    expect(model.canClearFinished).toBe(false);
  });

  it("list finished jobs after the pending ones, done full and checked, with Report and Remove", () => {
    const report = job("succeeded", {
      id: "rep",
      createdAt: 5,
      label: plugin("Checksums"),
      kind: "pluginTask",
      result: { report: { rows: 3 } },
    });
    const failed = job("failed", { id: "f", createdAt: 2, error: { code: "NO_SPACE", message: "x" } });
    const cancelled = job("cancelled", { id: "c", createdAt: 3, label: plugin("Pack c") });
    const sections = jobsSections(
      t,
      [report, failed, cancelled],
      (commandId) => commandId !== "job.reviewPlan",
    );
    expect(sections.map((section) => section.items.map((item) => item.id))).toEqual([["f"], ["rep", "c"]]);
    expect(sections[0]?.items[0]).toMatchObject({
      tone: "failed",
      lead: { commandId: "job.retry", name: 'Retry Copy "a.txt" to /work/dst' },
      end: { commandId: "job.remove" },
      detail: 'Copy "a.txt" to /work/dst · Failed: There is not enough space.',
    });
    expect(sections[1]?.items[0]).toMatchObject({
      tone: "plain",
      marker: "done",
      progress: { label: "Progress of Checksums", fraction: 1 },
      end: { commandId: "job.remove", name: "Remove Checksums" },
      detail: "Done",
      actions: [{ id: "job.showReport", label: "Report", name: "Report Checksums" }],
    });
    expect(sections[1]?.items[1]).toMatchObject({ tone: "muted", marker: "cancelled", detail: "Cancelled" });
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
    const [pending] = jobsSections(t, [running], () => true);
    expect(pending?.items[0]?.detail).toBe(
      'Copy "a.txt" to /work/dst · Running, 25 % · b.txt · 2 of 5 items',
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
    );
    expect(model.focusJobId).toBe("f");
    expect(model.bar?.label).toBe("Pending jobs");
    expect(model.all).toEqual({
      long: { text: "All jobs", name: "All jobs (1 running, 1 waiting to start, 1 failed)" },
      short: { text: "Jobs", name: "Jobs (1 running, 1 waiting to start, 1 failed)" },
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
        label: "Copy · a.txt",
        name: "Copy · a.txt",
        tone: "waiting",
        lead: { commandId: "job.start", name: "Start Copy · a.txt here", disabled: true, icon: "start" },
        end: { commandId: "job.discard", name: "Discard Copy · a.txt" },
        details: { commandId: "job.showDetails", name: "Copy · a.txt: Not started" },
      },
      {
        id: "f",
        label: "Pack c",
        name: "Pack c",
        tone: "failed",
        lead: { commandId: "job.retry", name: "Retry Pack c", icon: "retry" },
        end: { commandId: "job.remove", name: "Remove Pack c" },
        details: { commandId: "job.showDetails", name: "Pack c: Interrupted" },
      },
      {
        id: "r",
        label: "Copy · a.txt",
        name: 'Copy "a.txt" to /work/dst',
        tone: "plain",
        end: { commandId: "job.cancel", name: 'Cancel Copy "a.txt" to /work/dst' },
        details: { commandId: "job.showDetails", name: 'Copy "a.txt" to /work/dst: Running, 25 %' },
        progress: { label: 'Progress of Copy "a.txt" to /work/dst', fraction: 0.25 },
      },
    ]);
    const idle = jobsModel(
      t,
      corner,
      [job("succeeded")],
      () => undefined,
      () => true,
    );
    expect(idle.bar).toBeNull();
    // The jobs button stays in the status line without anything pending.
    expect(idle.all.long.text).toBe("All jobs");
    expect(idle.canClearFinished).toBe(true);
    const lingering = jobsModel(
      t,
      { ...corner, lingering: new Set(["j"]) },
      [job("succeeded")],
      () => undefined,
      () => true,
    );
    expect(lingering.bar?.items).toEqual([
      {
        id: "j",
        label: "Copy · a.txt",
        name: 'Copy "a.txt" to /work/dst',
        tone: "plain",
        marker: "done",
        end: { commandId: "job.remove", name: 'Remove Copy "a.txt" to /work/dst' },
        details: { commandId: "job.showDetails", name: 'Copy "a.txt" to /work/dst: Done' },
        progress: { label: 'Progress of Copy "a.txt" to /work/dst', fraction: 1 },
      },
    ]);
  });
});
