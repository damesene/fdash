import { describe, expect, it } from "vitest";
import { domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { createPlanJob, createPluginTaskJob } from "./job-factory.ts";
import {
  buildRetryPlan,
  checkRetryable,
  markRetried,
  removesSource,
  retryConflictPolicy,
} from "./job-retry.ts";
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

  it("marks the failed job with its retry once", () => {
    const marked = unwrap(markRetried(failed, "j2" as JobId));
    expect(marked).toMatchObject({ status: "failed", retriedAs: "j2", error: failed.error });
    expect(markRetried(marked, "j3" as JobId)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});
