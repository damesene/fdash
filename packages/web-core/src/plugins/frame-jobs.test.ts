import type { FrameJob, JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { FrameJobs, frameJobs } from "./frame-jobs.ts";

const PROGRESS = { phase: "working", bytesDone: 0, itemsDone: 0 } as const;
const BASE = {
  status: "running",
  label: { kind: "text", text: "x" },
  progress: PROGRESS,
  createdAt: 1,
  attempt: 1,
} as const;

function planJob(id: string, origin: NonNullable<JobDto["plan"]>["origin"]): JobDto {
  const plan = { id: `plan-of-${id}`, title: "x", origin, operations: [], conflictPolicy: "skip" as const };
  return { ...BASE, id, kind: "plan", plan: { ...plan, requiresConfirmation: true } };
}

function taskJob(id: string, pluginId: string, more: Partial<JobDto> = {}): JobDto {
  return {
    ...BASE,
    id,
    kind: "pluginTask",
    task: { pluginId, taskName: "scan", pluginVersion: "1.0.0" },
    ...more,
  };
}

describe("frameJobs", () => {
  it("shows a plugin its own tasks and plans, and nothing else", () => {
    const jobs = [
      taskJob("mine", "shelf"),
      taskJob("theirs", "other"),
      planJob("my-plan", { kind: "plugin", pluginId: "shelf" }),
      planJob("their-plan", { kind: "plugin", pluginId: "other" }),
      planJob("a-copy", { kind: "core" }),
      { ...taskJob("waiting", "shelf"), status: "draft" as const },
    ];
    expect(frameJobs(jobs, "shelf")).toEqual([
      { jobId: "mine", kind: "task", taskId: "scan", status: "running", progress: PROGRESS },
      { jobId: "my-plan", kind: "plan", planId: "plan-of-my-plan", status: "running", progress: PROGRESS },
    ]);
  });

  it("says the plan a task left, and an error without its details", () => {
    const error = { code: "PLUGIN_ERROR" as const, message: "No", details: { path: "/srv" } };
    const jobs = [
      taskJob("a", "shelf", { status: "succeeded", result: { planId: "p" } }),
      taskJob("b", "shelf", { status: "failed", error }),
    ];
    expect(frameJobs(jobs, "shelf")).toMatchObject([
      { planId: "p" },
      { error: { code: "PLUGIN_ERROR", message: "No" } },
    ]);
    expect(frameJobs(jobs, "shelf")[1]?.error).not.toHaveProperty("details");
  });
});

describe("FrameJobs", () => {
  const job = (jobId: string, status: FrameJob["status"]): FrameJob => ({
    ...{ jobId, status, kind: "task", taskId: "scan", progress: PROGRESS },
  });

  function told() {
    const posted: string[] = [];
    const jobs = new FrameJobs(({ jobId, status }) => posted.push(`${jobId} ${status}`));
    return { jobs, news: () => posted.splice(0) };
  }

  it("tells everything at the start, then only what changed", () => {
    const { jobs, news } = told();
    jobs.changed([job("a", "running"), job("b", "succeeded")]);
    expect(news()).toEqual([]);
    jobs.start();
    expect(news()).toEqual(["a running", "b succeeded"]);
    jobs.changed([job("a", "running"), job("b", "succeeded")]);
    expect(news()).toEqual([]);
    jobs.changed([job("a", "succeeded")]);
    expect(news()).toEqual(["a succeeded"]);
  });

  it("tells a job again once the page knows it is its own", () => {
    const { jobs, news } = told();
    jobs.start();
    jobs.changed([job("a", "succeeded")]);
    news();
    jobs.known("a");
    expect(news()).toEqual(["a succeeded"]);
    // Its first event may still be on its way.
    jobs.known("b");
    expect(news()).toEqual([]);
    jobs.changed([job("a", "succeeded"), job("b", "queued")]);
    expect(news()).toEqual(["b queued"]);
  });
});
