import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { listedJobs, pageTaskStep } from "./page-tasks.ts";

function task(id: string, status: JobDto["status"], more: Partial<JobDto> = {}, quiet = true): JobDto {
  return {
    id,
    kind: "pluginTask",
    status,
    label: { kind: "plugin", pluginId: "shelf", title: "Scan" },
    task: { pluginId: "shelf", taskName: "scan", pluginVersion: "1.0.0", ...(quiet ? { quiet: true } : {}) },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...more,
  };
}

const PLAN = { result: { planId: "plan-1" } };

describe("listedJobs", () => {
  it("leaves out a page's task only once it ended well and left nothing", () => {
    const listed: readonly JobDto["status"][] = [
      ...(["queued", "running", "waitingInput", "cancelling"] as const),
      ...(["failed", "interrupted"] as const),
    ];
    const jobs = [
      ...listed.map((status) => task(status, status)),
      task("done", "succeeded"),
      task("stopped", "cancelled"),
      task("plan", "succeeded", PLAN),
      task("report", "succeeded", { result: { report: { rows: 1 } } }),
      task("of-a-command", "succeeded", {}, false),
    ];
    expect(listedJobs(jobs).map((job) => job.id)).toEqual([...listed, "plan", "report", "of-a-command"]);
  });

  it("answers the same array when nothing is left out", () => {
    const jobs = [task("a", "running")];
    expect(listedJobs(jobs)).toBe(jobs);
  });
});

describe("pageTaskStep", () => {
  const started = new Map([["a", "tab-1"]]);
  const looking = { isShown: () => true, previewOpen: false };

  it("waits for a task that runs or is not known yet", () => {
    for (const jobs of [[], [task("a", "running")]]) {
      expect(pageTaskStep(jobs, started, looking)).toEqual({ settled: [] });
    }
  });

  it("previews the plan of a task that ended while its page is on screen", () => {
    const preview = { jobId: "a", planId: "plan-1" };
    expect(pageTaskStep([task("a", "succeeded", PLAN)], started, looking)).toEqual({
      preview,
      settled: ["a"],
    });
  });

  it("leaves the plan on the job's card when the page is not on screen", () => {
    const jobs = [task("a", "succeeded", PLAN)];
    expect(pageTaskStep(jobs, started, { ...looking, isShown: () => false })).toEqual({ settled: ["a"] });
  });

  it("waits while another preview is open, and opens one at a time", () => {
    const jobs = [task("a", "succeeded", PLAN), task("b", "succeeded", { result: { planId: "plan-2" } })];
    const both = new Map([...started, ["b", "tab-1"]]);
    expect(pageTaskStep(jobs, both, { ...looking, previewOpen: true })).toEqual({ settled: [] });
    expect(pageTaskStep(jobs, both, looking).settled).toEqual(["a"]);
  });

  it("is done with a task that left no plan or did not end well", () => {
    for (const job of [task("a", "succeeded"), task("a", "failed", PLAN), task("a", "cancelled")]) {
      expect(pageTaskStep([job], started, looking)).toEqual({ settled: ["a"] });
    }
  });
});
