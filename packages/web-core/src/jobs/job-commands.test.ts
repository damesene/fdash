import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/command-registry.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import {
  JOB_CARD_COMMAND_IDS,
  JOB_COMMANDS,
  JOB_ROW_EXTRA_COMMAND_IDS,
  type JobsContext,
} from "./job-commands.ts";

/** The core's commands a job's glyphs and buttons may run (`job-tiles.ts` picks one per edge). */
const JOB_ACTION_COMMAND_IDS = ["job.answer", ...JOB_ROW_EXTRA_COMMAND_IDS, "job.cancel", "job.remove"];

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
    showJobReport: (id) => void calls.push(`report ${id}`),
    reviewJobPlan: (id, planId) => void calls.push(`review ${id} ${planId}`),
  });
  return { registry, calls, context };
}

describe("job commands", () => {
  it("act from the keyboard on the focused jobs list row, a given target first (m6-accessibility item 1)", async () => {
    const { registry, calls, context } = setup([job("j1", "running"), job("j2", "running")]);
    expect(registry.isEnabled("job.cancel", context())).toBe(false);
    expect(await registry.execute("job.cancel", { ...context(), focusedJobId: "j1" })).toEqual({
      status: "ran",
    });
    expect(await registry.execute("job.cancel", { ...context("j2"), focusedJobId: "j1" })).toEqual({
      status: "ran",
    });
    expect(calls).toEqual(["cancel j1", "cancel j2"]);
  });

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

  it("offers on an outcome card Dismiss once the job ended", async () => {
    const jobs = [job("r", "running"), job("f", "failed"), job("i", "interrupted"), job("d", "succeeded")];
    const { registry, calls, context } = setup(jobs);
    const enabled = (id: string) =>
      JOB_CARD_COMMAND_IDS.filter((command) => registry.isEnabled(command, context(id)));
    expect(enabled("r")).toEqual([]);
    for (const id of ["f", "i", "d"]) expect(enabled(id)).toEqual(["job.dismissCard"]);
    await registry.execute("job.dismissCard", context("f"));
    expect(calls).toEqual(["dismiss f"]);
  });

  it("puts the enabled modules' card actions before the core's on an outcome card", () => {
    const modules = ENABLED_MODULES.jobActions.filter((action) => action.card === true);
    expect(JOB_CARD_COMMAND_IDS).toEqual([
      ...modules.map((action) => action.commandId),
      "job.showReport",
      "job.reviewPlan",
      "job.dismissCard",
    ]);
  });

  it("acts on the target job only when the action applies to it", async () => {
    const jobs = [job("w", "waitingInput", { question }), job("i", "interrupted"), job("d", "succeeded")];
    const { registry, calls, context } = setup(jobs);
    const enabled = (id: string) =>
      JOB_ACTION_COMMAND_IDS.filter((command) => registry.isEnabled(command, context(id)));
    expect(enabled("w")).toEqual(["job.answer", "job.cancel"]);
    expect(enabled("i")).toEqual(["job.remove"]);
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

  it("shows a job's details only for a target job", async () => {
    const { registry, calls, context } = setup([job("f", "failed")]);
    expect(registry.isEnabled("job.showDetails", context("f"))).toBe(true);
    expect(registry.isEnabled("job.showDetails", context())).toBe(false);
    await registry.execute("job.showDetails", context("f"));
    expect(calls).toEqual(["show f"]);
  });
});
