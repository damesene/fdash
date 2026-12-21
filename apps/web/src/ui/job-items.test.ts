import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { jobCardItem, jobsLabels, jobsModel } from "./job-items.ts";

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
  it("make a card with progress and the actions that apply, named after the job", () => {
    const card = jobCardItem(t, job("running"), (commandId) => commandId === "job.cancel");
    expect(card).toMatchObject({ status: "Running", failed: false, showProgress: true, fraction: 0.25 });
    expect(card.actions).toEqual([
      { id: "job.cancel", label: "Cancel", name: 'Cancel Copy "a.txt" to /work/dst' },
    ]);
  });

  it("draw a failed job's card as an error with its reason and Dismiss", () => {
    const failed = job("failed", { error: { code: "NO_SPACE", message: "x" } });
    const card = jobCardItem(t, failed, (commandId) => commandId === "job.dismissCard");
    expect(card).toMatchObject({
      status: "Failed: There is not enough space.",
      failed: true,
      showProgress: false,
    });
    expect(card.actions.map((action) => action.name)).toEqual(['Dismiss Copy "a.txt" to /work/dst']);
  });

  it("name the jobs indicator and the phone's strip by the running jobs and their progress", () => {
    expect(jobsLabels(t, { active: 0, queued: 0, waiting: 0, failed: 0 })).toEqual({
      label: "Jobs",
      text: "Jobs",
      stripText: "",
    });
    expect(jobsLabels(t, { active: 1, queued: 0, waiting: 0, failed: 0 })).toEqual({
      label: "Jobs, 1 running",
      text: "1",
      stripText: "1 job running",
    });
    expect(jobsLabels(t, { active: 2, queued: 0, waiting: 0, failed: 0, percent: 40 })).toEqual({
      label: "Jobs, 2 running, 40 %",
      text: "2 · 40 %",
      stripText: "2 jobs running · 40 %",
    });
  });

  it("count the drafts waiting to be pasted apart from the running jobs", () => {
    expect(jobsLabels(t, { active: 0, queued: 0, waiting: 1, failed: 0 })).toEqual({
      label: "Jobs, 1 waiting to paste",
      text: "1 waiting to paste",
      stripText: "1 waiting to paste",
    });
    expect(jobsLabels(t, { active: 1, queued: 0, waiting: 2, failed: 0, percent: 10 })).toEqual({
      label: "Jobs, 1 running, 10 %, 2 waiting to paste",
      text: "1 · 10 % · 2 waiting to paste",
      stripText: "1 job running · 10 % · 2 waiting to paste",
    });
  });

  it("list the drafts first as not started, with a Start icon button (disabled where it cannot go) and an X", () => {
    const source = (name: string) => ({ rootId: "work", segments: ["src", name] });
    const copy = job("draft", {
      id: "d1",
      createdAt: 2,
      draft: { mode: "copy", sources: [source("a.txt"), source("b.txt"), source("c.txt")] },
    });
    const cut = job("draft", {
      id: "d2",
      createdAt: 3,
      draft: { mode: "cut", sources: [source("Alien.mkv")] },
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
      { id: "clipboard.clear", label: "Discard", name: "Discard Move · Alien.mkv", icon: "discard" },
    ]);
    expect(model.items[1]?.actions[0]?.disabled).toBe(true);
  });
});
