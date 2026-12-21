import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/command-registry.ts";
import {
  JOB_CARD_COMMAND_IDS,
  JOB_COMMANDS,
  JOB_ROW_EXTRA_COMMAND_IDS,
  type JobsContext,
} from "./job-commands.ts";

/** The commands a job's glyphs and buttons may run (`job-tiles.ts` picks one per edge). */
const JOB_ACTION_COMMAND_IDS = [
  "job.retry",
  "job.answer",
  ...JOB_ROW_EXTRA_COMMAND_IDS,
  "job.cancel",
  "job.remove",
];

const question = {
  questionId: "q1",
  kind: "conflict" as const,
  source: { rootId: "w", segments: ["a"] },
  target: { rootId: "w", segments: ["b"] },
};

function job(id: string, status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

function setup(jobs: readonly JobDto[]) {
  const registry = new CommandRegistry<JobsContext>();
  for (const command of JOB_COMMANDS) registry.register(command);
  const calls: string[] = [];
  const context = (targetJobId?: string): JobsContext => ({
    jobs,
    ...(targetJobId === undefined ? {} : { targetJobId }),
    toggleJobs: () => void calls.push("toggle"),
    toggleJobsPin: () => void calls.push("pin"),
    showJob: (id) => void calls.push(`show ${id}`),
    dismissJobCard: (id) => void calls.push(`dismiss ${id}`),
    answerJob: (id) => void calls.push(`answer ${id}`),
    runJobAction: (id, action) => void calls.push(`${action} ${id}`),
    clearFinishedJobs: () => void calls.push("clear finished"),
    showJobReport: (id) => void calls.push(`report ${id}`),
    reviewJobPlan: (id, planId) => void calls.push(`review ${id} ${planId}`),
  });
  return { registry, calls, context };
}

describe("job commands", () => {
  it("toggles the drawer without a target", async () => {
    const { registry, calls, context } = setup([]);
    expect(await registry.execute("jobs.toggle", context())).toEqual({ status: "ran" });
    expect(calls).toEqual(["toggle"]);
  });

  it("pins the panel without a target", async () => {
    const { registry, calls, context } = setup([]);
    await registry.execute("jobs.togglePin", context());
    expect(calls).toEqual(["pin"]);
  });

  it("clears the finished jobs only while a done or cancelled job is listed", async () => {
    const pendingOnly = setup([job("f", "failed"), job("r", "running"), job("d", "draft")]);
    expect(pendingOnly.registry.isEnabled("jobs.clearFinished", pendingOnly.context())).toBe(false);
    for (const status of ["succeeded", "cancelled"] as const) {
      const { registry, calls, context } = setup([job("f", "failed"), job("s", status)]);
      expect(registry.isEnabled("jobs.clearFinished", context())).toBe(true);
      await registry.execute("jobs.clearFinished", context());
      expect(calls).toEqual(["clear finished"]);
    }
  });

  it("offers on an outcome card Retry on a failure and Dismiss once the job ended", async () => {
    const jobs = [job("r", "running"), job("f", "failed"), job("i", "interrupted"), job("d", "succeeded")];
    const { registry, calls, context } = setup(jobs);
    const enabled = (id: string) =>
      JOB_CARD_COMMAND_IDS.filter((command) => registry.isEnabled(command, context(id)));
    expect(enabled("r")).toEqual([]);
    expect(enabled("f")).toEqual(["job.retry", "job.dismissCard"]);
    expect(enabled("i")).toEqual(["job.retry", "job.dismissCard"]);
    expect(enabled("d")).toEqual(["job.dismissCard"]);
    await registry.execute("job.dismissCard", context("f"));
    expect(calls).toEqual(["dismiss f"]);
  });

  it("acts on the target job only when the action applies to it", async () => {
    const jobs = [job("w", "waitingInput", { question }), job("i", "interrupted"), job("d", "succeeded")];
    const { registry, calls, context } = setup(jobs);
    const enabled = (id: string) =>
      JOB_ACTION_COMMAND_IDS.filter((command) => registry.isEnabled(command, context(id)));
    expect(enabled("w")).toEqual(["job.answer", "job.cancel"]);
    expect(enabled("i")).toEqual(["job.retry", "job.remove"]);
    expect(enabled("d")).toEqual(["job.remove"]);
    expect(enabled("missing")).toEqual([]);
    // From the keyboard there is no target: job commands do nothing.
    expect(JOB_ACTION_COMMAND_IDS.filter((command) => registry.isEnabled(command, context()))).toEqual([]);

    await registry.execute("job.answer", context("w"));
    await registry.execute("job.cancel", context("w"));
    await registry.execute("job.resume", context("i"));
    await registry.execute("job.remove", context("d"));
    expect(calls).toEqual(["answer w", "cancel w", "resume i", "discard d"]);
  });

  it("shows the report or the proposed plan of a plugin task that succeeded", async () => {
    const task = { kind: "pluginTask" as const, task: { pluginId: "p", taskName: "t", pluginVersion: "1" } };
    const jobs = [
      job("r", "succeeded", { ...task, result: { report: { rows: 2 } } }),
      job("p", "succeeded", { ...task, result: { planId: "plan-1" } }),
      job("running", "running", task),
      job("core", "succeeded", { result: { planId: "plan-2" } }),
    ];
    const { registry, calls, context } = setup(jobs);
    const enabled = (id: string) =>
      ["job.showReport", "job.reviewPlan"].filter((command) => registry.isEnabled(command, context(id)));
    expect(enabled("r")).toEqual(["job.showReport"]);
    expect(enabled("p")).toEqual(["job.reviewPlan"]);
    expect(enabled("running")).toEqual([]);
    expect(enabled("core")).toEqual([]);
    await registry.execute("job.showReport", context("r"));
    await registry.execute("job.reviewPlan", context("p"));
    expect(calls).toEqual(["report r", "review p plan-1"]);
  });

  it("retries by state: resumes an interrupted job, runs a failed plan again; shows details", async () => {
    const jobs = [
      job("i", "interrupted"),
      job("n", "interrupted", { notResumable: { reason: "plugin removed" } }),
      job("f", "failed"),
      job("again", "failed", { retriedAs: "f2" }),
      job("task", "failed", { kind: "pluginTask" }),
    ];
    const { registry, calls, context } = setup(jobs);
    expect(registry.isEnabled("job.retry", context("i"))).toBe(true);
    expect(registry.isEnabled("job.retry", context("n"))).toBe(false);
    expect(registry.isEnabled("job.retry", context("f"))).toBe(true);
    expect(registry.isEnabled("job.retry", context("again"))).toBe(false);
    expect(registry.isEnabled("job.retry", context("task"))).toBe(false);
    expect(registry.isEnabled("job.retry", context())).toBe(false);
    expect(registry.isEnabled("job.showDetails", context("f"))).toBe(true);
    expect(registry.isEnabled("job.showDetails", context())).toBe(false);
    await registry.execute("job.retry", context("i"));
    await registry.execute("job.retry", context("f"));
    await registry.execute("job.showDetails", context("f"));
    expect(calls).toEqual(["resume i", "retry f", "show f"]);
  });
});
