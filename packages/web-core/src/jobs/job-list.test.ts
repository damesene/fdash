import type { JobDto, WsServerMessage } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  applyJobEvent,
  canCancel,
  canDiscard,
  canResume,
  isActiveJob,
  progressFraction,
  sortJobs,
} from "./job-list.ts";

const job = (id: string, status: JobDto["status"], createdAt = 1): JobDto => ({
  id,
  kind: "plan",
  status,
  label: { kind: "text", text: `Job ${id}` },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt,
  attempt: 1,
});
const question = {
  questionId: "q1",
  kind: "conflict" as const,
  source: { rootId: "media", segments: ["a"] },
  target: { rootId: "media", segments: ["b", "a"] },
};
const event = (message: Omit<WsServerMessage, "seq" | "version">) =>
  ({ seq: 1, version: 1, ...message }) as WsServerMessage;

describe("job list", () => {
  it("adds and replaces jobs, patches progress and questions, and ignores other events", () => {
    let jobs: readonly JobDto[] = [job("a", "queued")];
    jobs = applyJobEvent(jobs, event({ type: "job.updated", payload: { job: job("b", "running") } }));
    jobs = applyJobEvent(jobs, event({ type: "job.updated", payload: { job: job("a", "running") } }));
    const progress = { phase: "working" as const, bytesDone: 5, bytesTotal: 10, itemsDone: 1 };
    jobs = applyJobEvent(jobs, event({ type: "job.progress", payload: { id: "a", progress } }));
    jobs = applyJobEvent(jobs, event({ type: "job.question", payload: { id: "b", question } }));
    expect(jobs.map((j) => [j.id, j.status])).toEqual([
      ["a", "running"],
      ["b", "waitingInput"],
    ]);
    expect(progressFraction(jobs[0] as JobDto)).toBe(0.5);
    // A later job.updated without the question keeps it while the job waits.
    jobs = applyJobEvent(jobs, event({ type: "job.updated", payload: { job: job("b", "waitingInput") } }));
    expect(jobs.find((j) => j.id === "b")?.question).toEqual(question);
    // Running again: the question is gone.
    jobs = applyJobEvent(jobs, event({ type: "job.updated", payload: { job: job("b", "running") } }));
    expect(jobs.find((j) => j.id === "b")?.question).toBeUndefined();
    const same = applyJobEvent(jobs, event({ type: "settings.changed", payload: { revision: 2 } }));
    expect(same).toBe(jobs);
    expect(applyJobEvent(jobs, event({ type: "job.progress", payload: { id: "zzz", progress } }))).toBe(jobs);
  });

  it("drops a removed job and leaves the list unchanged for an unknown one", () => {
    const jobs: readonly JobDto[] = [job("a", "succeeded"), job("b", "interrupted")];
    const removed = applyJobEvent(jobs, event({ type: "job.removed", payload: { id: "b" } }));
    expect(removed.map((j) => j.id)).toEqual(["a"]);
    expect(applyJobEvent(removed, event({ type: "job.removed", payload: { id: "b" } }))).toBe(removed);
  });

  it("orders active jobs first, then the newest, and offers the right actions", () => {
    const jobs = [job("old", "succeeded", 1), job("new", "failed", 5), job("busy", "running", 2)];
    expect(sortJobs(jobs).map((j) => j.id)).toEqual(["busy", "new", "old"]);
    expect(isActiveJob(job("x", "cancelling"))).toBe(true);
    expect([canCancel(job("x", "running")), canCancel(job("x", "cancelling"))]).toEqual([true, false]);
    expect(canResume(job("x", "interrupted"))).toBe(true);
    expect(canResume({ ...job("x", "interrupted"), notResumable: { reason: "format" } })).toBe(false);
    expect([canDiscard(job("x", "interrupted")), canDiscard(job("x", "queued"))]).toEqual([true, false]);
    expect(progressFraction(job("x", "running"))).toBeUndefined();
    expect(progressFraction(job("x", "succeeded"))).toBe(1);
  });
});
