import type { FrameJob, JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { FoundJob } from "./frame-calls.ts";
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
    const jobs = new FrameJobs(
      ({ jobId, status }) => posted.push(`${jobId} ${status}`),
      async () => "unknown",
    );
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

describe("FrameJobs, a job missing from the list", () => {
  const RUNNING: FrameJob = {
    ...{ jobId: "a", status: "running", kind: "task", taskId: "scan", progress: PROGRESS },
  };
  const ENDED: FrameJob = { ...RUNNING, status: "succeeded", planId: "p" };

  /** A page that was told job `a` runs; the core's answers come when the test gives them. */
  function away() {
    const posted: FrameJob[] = [];
    const asked: { readonly id: string; readonly answer: (found: FoundJob) => Promise<void> }[] = [];
    const jobs = new FrameJobs(
      (job) => posted.push(job),
      (id) =>
        new Promise((resolve) => {
          const answer = async (found: FoundJob) => {
            resolve(found);
            await Promise.resolve();
            await Promise.resolve();
          };
          asked.push({ id, answer });
        }),
    );
    jobs.start();
    jobs.changed([RUNNING]);
    posted.length = 0;
    return { jobs, posted, asked };
  }

  it("is asked for once and its end is told", async () => {
    const { jobs, posted, asked } = away();
    jobs.changed([]);
    jobs.changed([]);
    expect(asked.map(({ id }) => id)).toEqual(["a"]);
    expect(posted).toEqual([]);
    await asked[0]?.answer(ENDED);
    expect(posted).toEqual([ENDED]);
    jobs.changed([]);
    jobs.changed([]);
    expect([asked.length, posted.length]).toEqual([1, 1]);
  });

  it("that the core does not have any more has failed, for all fdash can say", async () => {
    const { jobs, posted, asked } = away();
    jobs.changed([]);
    await asked[0]?.answer("gone");
    const error = { code: "NOT_FOUND", message: "fdash no longer knows how it ended" };
    expect(posted).toEqual([{ ...RUNNING, status: "failed", error }]);
    jobs.changed([]);
    expect(asked).toHaveLength(1);
  });

  it("is asked for again with the next list when the core was not reached", async () => {
    const { jobs, posted, asked } = away();
    jobs.changed([]);
    await asked[0]?.answer("unknown");
    expect([asked.length, posted.length]).toEqual([1, 0]);
    jobs.changed([]);
    // This list comes before the answer to the second question.
    jobs.changed([]);
    expect(asked).toHaveLength(2);
    await asked[1]?.answer("unknown");
    expect(asked).toHaveLength(3);
    await asked[2]?.answer(ENDED);
    expect(posted).toEqual([ENDED]);
  });

  it("still runs when the list was asked for before it started", async () => {
    const { jobs, posted, asked } = away();
    jobs.changed([]);
    await asked[0]?.answer(RUNNING);
    expect(posted).toEqual([]);
    jobs.changed([ENDED]);
    expect(posted).toEqual([ENDED]);
    expect(asked).toHaveLength(1);
  });

  it("that is listed again before the answer is told from the list", async () => {
    const { jobs, posted, asked } = away();
    jobs.changed([]);
    jobs.changed([ENDED]);
    await asked[0]?.answer(RUNNING);
    expect(posted).toEqual([ENDED]);
  });

  it("is still watched when the page learns meanwhile that it is its own", () => {
    const { jobs, asked } = away();
    jobs.known("a");
    jobs.changed([]);
    jobs.known("a");
    expect(asked).toHaveLength(1);
  });

  it("is not asked for when it had ended, and nothing is told once the page is closed", async () => {
    const ended = away();
    ended.jobs.changed([ENDED]);
    ended.jobs.changed([]);
    expect(ended.asked).toEqual([]);
    const closed = away();
    closed.jobs.changed([]);
    closed.jobs.close();
    await closed.asked[0]?.answer(ENDED);
    closed.jobs.changed([]);
    expect([closed.asked.length, closed.posted.length]).toEqual([1, 0]);
  });
});
