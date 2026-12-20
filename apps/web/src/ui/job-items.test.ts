import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { jobCardItem, jobsLabels } from "./job-items.ts";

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
    expect(jobsLabels(t, { active: 0 })).toEqual({ label: "Jobs", text: "Jobs", stripText: "" });
    expect(jobsLabels(t, { active: 1 })).toEqual({
      label: "Jobs, 1 running",
      text: "1",
      stripText: "1 job running",
    });
    expect(jobsLabels(t, { active: 2, percent: 40 })).toEqual({
      label: "Jobs, 2 running, 40 %",
      text: "2 · 40 %",
      stripText: "2 jobs running · 40 %",
    });
  });
});
