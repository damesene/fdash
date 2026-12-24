import type { ConflictPolicy } from "./conflict.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { JobId, PlanId } from "./ids.ts";
import type { Job } from "./job.ts";
import { parseStepRef, stepRef } from "./job-step.ts";
import { type Operation, operationSources } from "./operation.ts";
import { createPlan, type Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { IntendedStep, RecordedStep } from "./step-intent.ts";

/**
 * Retrying a failed job (owner decision 2026-12-21): a NEW job runs the failed job's plan again;
 * the failed job stays in the history with its error and points to its retry (`retriedAs`), so
 * the jobs bar shows the new job only. `failed` stays terminal: no transition leaves it.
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

/** Operations that remove their source when they are done (a later run finds the source gone). */
export function removesSource(operation: Operation): boolean {
  return operation.type === "move" || operation.type === "rename" || operation.type === "delete";
}

/**
 * The conflict policy of a retry. Items the failed run finished are at their targets now, so a
 * policy that would act on them again wrongly becomes `skip`: `rename` would make a second copy
 * of each, `ask` would ask about each. `overwrite`, `overwriteIfNewer` and `skip` stay, because
 * they treat an item already done correctly (written again with the same content, or left).
 */
export function retryConflictPolicy(policy: ConflictPolicy): ConflictPolicy {
  return policy === "ask" || policy === "rename" ? "skip" : policy;
}

/**
 * The plan a retry runs: the failed plan under a new id, without the operations listed in `done`
 * (ones that removed their source and finished, found by the caller from the recorded steps), and
 * with {@link retryConflictPolicy}. `VALIDATION_ERROR` when nothing is left to run.
 */
export function buildRetryPlan(
  failed: Plan,
  id: PlanId,
  done: ReadonlySet<number>,
): Result<Plan, DomainError> {
  const operations = failed.operations.filter((_, index) => !done.has(index));
  if (operations.length === 0) {
    return err(domainError("VALIDATION_ERROR", "Everything of this job was done; nothing is left to retry"));
  }
  return ok(
    createPlan({
      id,
      title: failed.title,
      origin: failed.origin,
      operations,
      conflictPolicy: retryConflictPolicy(failed.conflictPolicy),
    }),
  );
}

/** A step the failed run recorded and did not end well: it did a part of it, all of it or nothing. */
export type BegunStep = Extract<RecordedStep, { status: "started" }>;

/**
 * What the retry gets from the failed run's records: the steps it began, under the numbers their
 * operations have in the retry's plan ({@link buildRetryPlan} with the same `done`). So the retry
 * judges them as a resumed job does: a move that copied a file completely ends by removing the
 * source, and nothing without that proof is removed. A plugin operation runs again from its start.
 */
export function carriedSteps(
  failed: Plan,
  done: ReadonlySet<number>,
  begun: readonly BegunStep[],
): readonly IntendedStep[] {
  const numbers = new Map<number, number>();
  for (const index of failed.operations.keys()) if (!done.has(index)) numbers.set(index, numbers.size);
  return begun.flatMap(({ ref, target, intent }): IntendedStep[] => {
    const parsed = parseStepRef(ref);
    const operation = parsed === undefined ? undefined : failed.operations[parsed.operationIndex];
    const operationIndex = parsed === undefined ? undefined : numbers.get(parsed.operationIndex);
    if (parsed === undefined || operation === undefined || operationIndex === undefined) return [];
    if (operation.type === "pluginOperation") return [];
    const [from = target] = operationSources(operation);
    const source = parsed.relative.reduce((path, name) => path.child(name), from);
    return [{ operationIndex, ref: stepRef(operationIndex, parsed.relative), source, target, intent }];
  });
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
