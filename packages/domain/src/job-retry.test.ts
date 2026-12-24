import { describe, expect, it } from "vitest";
import { parseEntryName } from "./entry-name.ts";
import { domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { createPlanJob, createPluginTaskJob } from "./job-factory.ts";
import {
  buildRetryPlan,
  checkRetryable,
  markRetried,
  remainingPlan,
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

  it("builds the whole plan under a new id, so recorded steps keep their numbers", () => {
    const retry = buildRetryPlan(plan, "p2" as PlanId);
    expect(retry).toEqual({ ...plan, id: "p2", conflictPolicy: "skip" });
  });

  it("knows what is left to do", () => {
    expect(unwrap(remainingPlan(plan, new Set([0]))).operations).toEqual([plan.operations[1]]);
    expect(remainingPlan(plan, new Set([0, 1]))).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("needs no confirmation for what is left once the deletes are done", () => {
    const deleting = createPlan({
      ...plan,
      operations: [{ type: "delete", path: p("/media/c") }, ...plan.operations],
    });
    expect(deleting.requiresConfirmation).toBe(true);
    expect(unwrap(remainingPlan(deleting, new Set([0]))).requiresConfirmation).toBe(false);
    expect(unwrap(remainingPlan(deleting, new Set([1]))).requiresConfirmation).toBe(true);
  });

  it("reads back what a step's ref names", () => {
    const name = (text: string) => unwrap(parseEntryName(text));
    const relative = ["x%", "y"].map(name);
    expect(parseStepRef(stepRef(1, relative))).toEqual({ operationIndex: 1, relative });
    expect(parseStepRef(stepRef(12, []))).toEqual({ operationIndex: 12, relative: [] });
    expect(parseStepRef("1:%zz" as StepRef)).toBeUndefined();
    expect(parseStepRef("x" as StepRef)).toBeUndefined();
  });

  it("marks the failed job with its retry once", () => {
    const marked = unwrap(markRetried(failed, "j2" as JobId));
    expect(marked).toMatchObject({ status: "failed", retriedAs: "j2", error: failed.error });
    expect(markRetried(marked, "j3" as JobId)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});
