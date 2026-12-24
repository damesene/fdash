import { describe, expect, it } from "vitest";
import { parseEntryName } from "./entry-name.ts";
import { domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { createPlanJob, createPluginTaskJob } from "./job-factory.ts";
import {
  type BegunStep,
  buildRetryPlan,
  carriedSteps,
  checkRetryable,
  markRetried,
  removesSource,
  retryConflictPolicy,
} from "./job-retry.ts";
import { parseStepRef, type StepRef, stepRef } from "./job-step.ts";
import { createPlan } from "./plan.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const plan = createPlan({
  id: "p1" as PlanId,
  title: "Copy 2 items",
  origin: { kind: "core" },
  operations: [
    { type: "move", from: p("/media/a"), to: p("/media/out/a") },
    { type: "copy", from: p("/media/b"), to: p("/media/out/b") },
  ],
  conflictPolicy: "rename",
});
const failed: Job = {
  ...createPlanJob({ id: "j1" as JobId, ownerId: "owner" as UserId, plan, now: 1 }),
  status: "failed",
  error: domainError("PERMISSION_DENIED", "Read-only"),
};

describe("retrying a failed job", () => {
  it("accepts only a failed plan job", () => {
    expect(checkRetryable(failed).ok).toBe(true);
    expect(checkRetryable({ ...failed, status: "succeeded" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_TRANSITION" },
    });
    const task = createPluginTaskJob({
      id: "t" as JobId,
      ownerId: "owner" as UserId,
      task: { pluginId: "x", taskName: "y", input: null, pluginVersion: "1.0.0" },
      label: { kind: "plugin", pluginId: "x", title: "Task" },
      now: 1,
    });
    expect(checkRetryable({ ...task, status: "failed" })).toMatchObject({
      ok: false,
      error: { code: "UNSUPPORTED" },
    });
  });

  it("turns policies that would act on finished items again into skip", () => {
    expect(retryConflictPolicy("ask")).toBe("skip");
    expect(retryConflictPolicy("rename")).toBe("skip");
    expect(retryConflictPolicy("skip")).toBe("skip");
    expect(retryConflictPolicy("overwrite")).toBe("overwrite");
    expect(retryConflictPolicy("overwriteIfNewer")).toBe("overwriteIfNewer");
  });

  it("builds the plan under a new id without the operations already done", () => {
    const retry = unwrap(buildRetryPlan(plan, "p2" as PlanId, new Set([0])));
    expect(retry.id).toBe("p2");
    expect(retry.title).toBe(plan.title);
    expect(retry.conflictPolicy).toBe("skip");
    expect(retry.operations).toEqual([plan.operations[1]]);
    expect(buildRetryPlan(plan, "p3" as PlanId, new Set([0, 1]))).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("knows which operations remove their source", () => {
    expect(plan.operations.map(removesSource)).toEqual([true, false]);
  });

  it("carries over the steps the failed run began, under the retry's numbers", () => {
    const name = (text: string) => unwrap(parseEntryName(text));
    const begun = (index: number, relative: string[], target: string): BegunStep => ({
      ref: stepRef(index, relative.map(name)),
      status: "started",
      target: p(target),
      intent: { source: { kind: "file", size: 1, mtimeMs: 5 } },
    });
    const inside = begun(1, ["x%", "y"], "/media/out/b/x%25/y");
    const carried = carriedSteps(plan, new Set([0]), [begun(0, [], "/media/out/a"), inside]);
    expect(carried).toEqual([
      {
        operationIndex: 0,
        ref: "0:x%25/y",
        source: p("/media/b/x%25/y"),
        target: inside.target,
        intent: inside.intent,
      },
    ]);
    // A ref this version cannot read proves nothing.
    expect(carriedSteps(plan, new Set(), [{ ...inside, ref: "1:%zz" as StepRef }])).toEqual([]);
    expect(parseStepRef("x" as StepRef)).toBeUndefined();
    expect(parseStepRef(stepRef(12, []))).toEqual({ operationIndex: 12, relative: [] });
  });

  it("marks the failed job with its retry once", () => {
    const marked = unwrap(markRetried(failed, "j2" as JobId));
    expect(marked).toMatchObject({ status: "failed", retriedAs: "j2", error: failed.error });
    expect(markRetried(marked, "j3" as JobId)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});
