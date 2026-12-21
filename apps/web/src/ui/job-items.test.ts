import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { jobCardItem, jobsModel } from "./job-items.ts";

const { t } = createI18n();

function job(status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id: "j",
    kind: "plan",
    status,
    label: 'Copy "a.txt" to /work/dst',
    progress: { phase: "working", bytesDone: 1, bytesTotal: 4, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

describe("job items", () => {
  it("make an outcome card: Done with the actions that apply, named after the job", () => {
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
      draft: { kind: "transfer", mode: "copy", sources: [source("a.txt"), source("b.txt"), source("c.txt")] },
    });
    const cut = job("draft", {
      id: "d2",
      createdAt: 3,
      draft: { kind: "transfer", mode: "cut", sources: [source("Alien.mkv")] },
    });
    const running = job("running", { id: "r" });
    const corner = {
      open: false,
      pinned: false,
      panelId: "p",
      summary: { active: 1, queued: 0, waiting: 2, failed: 0 },
      cards: { drafts: [], cards: [], more: 0 },
      focusJobId: undefined,
      toggle: () => undefined,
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
    expect(model.items.map((item) => [item.label, item.status])).toEqual([
      ["Move · Alien.mkv", "Not started"],
      ["Copy · 3 items", "Not started"],
      ['Copy "a.txt" to /work/dst', "Running"],
    ]);
    expect(model.items[0]?.actions).toEqual([
      {
        id: "job.start",
        label: "Start",
        name: "Start Move · Alien.mkv here",
        primary: true,
        icon: "start",
        disabled: false,
      },
      { id: "job.discard", label: "Discard", name: "Discard Move · Alien.mkv", icon: "discard" },
    ]);
    expect(model.items[1]?.actions[0]?.disabled).toBe(true);
  });

  it("draw the jobs bar's chips newest first, with their glyph buttons named after the job", () => {
    const draft = job("draft", {
      id: "d",
      createdAt: 3,
      draft: { kind: "transfer", mode: "copy", sources: [{ rootId: "work", segments: ["a.txt"] }] },
    });
    const failed = job("interrupted", { id: "f", createdAt: 2, label: "Pack c" });
    const running = job("running", { id: "r", createdAt: 1 });
    const corner = {
      open: true,
      pinned: false,
      panelId: "list",
      summary: { active: 1, queued: 0, waiting: 1, failed: 1, percent: 25 },
      cards: { drafts: [], cards: [], more: 0 },
      focusJobId: "f",
      toggle: () => undefined,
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
    expect(model.bar?.all).toEqual({
      name: "All jobs (1 running, 1 waiting to start, 1 failed)",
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
        tone: "waiting",
        lead: { commandId: "job.start", name: "Start Copy · a.txt here", disabled: true, icon: "start" },
        end: { commandId: "job.discard", name: "Discard Copy · a.txt" },
        details: { commandId: "job.showDetails", name: "Copy · a.txt: Not started" },
      },
      {
        id: "f",
        label: "Pack c",
        tone: "failed",
        lead: { commandId: "job.retry", name: "Retry Pack c", icon: "retry" },
        end: { commandId: "job.remove", name: "Remove Pack c" },
        details: { commandId: "job.showDetails", name: "Pack c: Interrupted" },
      },
      {
        id: "r",
        label: 'Copy "a.txt" to /work/dst',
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
  });
});
