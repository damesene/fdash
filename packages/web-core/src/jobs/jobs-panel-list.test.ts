import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { jobsBarItems } from "./jobs-bar.ts";
import { jobsPanelList } from "./jobs-panel-list.ts";

function job(id: string, status: JobDto["status"], createdAt: number, extra: Partial<JobDto> = {}): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt,
    attempt: 1,
    ...extra,
  };
}

const draft = (id: string, createdAt: number) =>
  job(id, "draft", createdAt, {
    draft: { kind: "transfer", mode: "copy", sources: [{ rootId: "w", segments: [id] }] },
  });

describe("the jobs list", () => {
  it("lists the pending jobs first, then the finished ones, each newest first", () => {
    const jobs = [
      job("done-old", "succeeded", 1),
      job("run", "running", 2),
      draft("d", 3),
      job("failed", "failed", 4),
      job("retried", "failed", 5, { retriedAs: "retry" }),
      job("retry", "queued", 6),
      job("cancelled", "cancelled", 7),
      job("done-new", "succeeded", 8),
      job("int", "interrupted", 0),
    ];
    const list = jobsPanelList(jobs);
    expect(list.pending.map((item) => item.jobId)).toEqual(["retry", "failed", "d", "run", "int"]);
    expect(list.finished.map((item) => item.jobId)).toEqual(["done-new", "cancelled", "retried", "done-old"]);
    expect(list.clearable).toBe(true);
  });

  it("gives a row the same tile as its chip", () => {
    const jobs = [job("run", "running", 2), draft("d", 3), job("failed", "failed", 4)];
    expect(jobsPanelList(jobs).pending).toEqual(jobsBarItems(jobs));
  });

  it("gives a retried failure no Retry, and a finished job Remove", () => {
    const [retried, done] = jobsPanelList([
      job("r", "failed", 2, { retriedAs: "x" }),
      job("s", "succeeded", 1),
    ]).finished;
    expect(retried).toMatchObject({ kind: "failed", endCommandId: "job.remove" });
    expect(retried?.leadCommandId).toBeUndefined();
    expect(done).toMatchObject({ kind: "done", fraction: 1, endCommandId: "job.remove" });
  });

  it("has nothing to clear while only failed or unfinished jobs are listed", () => {
    expect(jobsPanelList([job("f", "failed", 1), job("r", "running", 2), draft("d", 3)]).clearable).toBe(
      false,
    );
    expect(jobsPanelList([])).toEqual({ pending: [], finished: [], clearable: false });
  });
});
