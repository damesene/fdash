import type { ConflictPolicy } from "./conflict.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { JobId, PlanId } from "./ids.ts";
import type { Job } from "./job.ts";
import { createPlan, type Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Retrying a failed job (owner decision 2026-12-21): a NEW job runs the failed job's plan again;
 * the failed job stays in the history with its error and points to its retry (`retriedAs`), so
 * the jobs bar shows the new job only. `failed` stays terminal: no transition leaves it.
 *
 * The retry goes on where the failed job stopped, as a resumed job does: it has the same operations
 * under the same numbers, gets every step the failed job recorded, and counts as its next attempt.
 */

/** Whether a job can be retried now: a failed plan job not retried before. */
export function checkRetryable(job: Job): Result<Plan, DomainError> {
  if (job.status !== "failed") {
    return err(
      domainError("INVALID_TRANSITION", `Only a failed job can be retried, not '${job.status}'`, {
        jobId: job.id,
        status: job.status,
      }),
    );
  }
  if (job.kind !== "plan" || job.plan === undefined) {
    return err(domainError("UNSUPPORTED", "Only a job that runs a plan can be retried", { jobId: job.id }));
  }
  return ok(job.plan);
}

/**
 * The conflict policy of a retry (brief 5.4): `ask` and `rename` become `skip`, so it neither asks
 * about nor makes another copy of an item it cannot prove to be the failed job's own.
 */
export function retryConflictPolicy(policy: ConflictPolicy): ConflictPolicy {
  return policy === "ask" || policy === "rename" ? "skip" : policy;
}

/** The plan a retry runs: the failed one under a new id, with {@link retryConflictPolicy}. */
export function buildRetryPlan(failed: Plan, id: PlanId): Plan {
  return createPlan({
    id,
    title: failed.title,
    origin: failed.origin,
    operations: failed.operations,
    conflictPolicy: retryConflictPolicy(failed.conflictPolicy),
  });
}

/**
 * What of a retry's plan is still to do, for the checks a submitted plan gets: without the operations
 * in `ended`, whose sources may be gone. `VALIDATION_ERROR` when nothing is left.
 */
export function remainingPlan(plan: Plan, ended: ReadonlySet<number>): Result<Plan, DomainError> {
  const operations = plan.operations.filter((_, index) => !ended.has(index));
  if (operations.length === 0) {
    return err(domainError("VALIDATION_ERROR", "Everything of this job was done; nothing is left to retry"));
  }
  return ok({ ...plan, operations });
}

/** The failed job marked as retried by `retryId` (it leaves the jobs bar, stays in the history). */
export function markRetried(job: Job, retryId: JobId): Result<Job, DomainError> {
  const retryable = checkRetryable(job);
  if (!retryable.ok) return retryable;
  if (job.retriedAs !== undefined) {
    return err(
      domainError("CONFLICT", "This job was retried already", { jobId: job.id, retriedAs: job.retriedAs }),
    );
  }
  return ok({ ...job, retriedAs: retryId });
}
