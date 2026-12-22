import {
  canTransition,
  type DomainError,
  domainError,
  type Job,
  type JobId,
  type JobStatus,
  operationSources,
  operationWrites,
  type Result,
  transitionJob,
} from "@fdash-app/domain";
import { answerFits, type JobAnswer, type JobQuestion } from "../jobs.ts";
import type { WorkerEvent } from "../ports/worker-pool.ts";

/** Pure rules of the `JobCoordinator`: lanes, room, roots, transitions and worker outcomes. */

/** A plan with at most this many operations, all of them metadata only, takes the fast lane. */
export const FAST_LANE_MAX_OPERATIONS = 20;

export type Lane = "fast" | "normal";

/** Small metadata-only plans take the fast lane (brief 7.2). */
export function laneOf(job: Job): Lane {
  const operations = job.plan?.operations;
  if (operations === undefined || operations.length === 0 || operations.length > FAST_LANE_MAX_OPERATIONS) {
    return "normal";
  }
  return operations.every((operation) => ["mkdir", "rename", "writeFile"].includes(operation.type))
    ? "fast"
    : "normal";
}

/** Configured roots a job reads or writes (mounted paths count for their configured root). */
export function rootsOf(job: Job): ReadonlySet<string> {
  const roots = new Set<string>();
  for (const operation of job.plan?.operations ?? []) {
    for (const path of [...operationSources(operation), ...operationWrites(operation)])
      roots.add(path.rootId);
  }
  return roots;
}

/**
 * A transition through the domain state machine. A job waiting for input whose worker ends passes
 * through `running`, the only status from which it may finish (brief 5.4 table).
 */
export function settle(job: Job, to: JobStatus, now: number, error?: DomainError): Result<Job, DomainError> {
  const options = error === undefined ? { now } : { now, error };
  if (job.status === "waitingInput" && !canTransition("waitingInput", to) && canTransition("running", to)) {
    const resumed = transitionJob(job, "running", { now });
    return resumed.ok ? transitionJob(resumed.value, to, options) : resumed;
  }
  return transitionJob(job, to, options);
}

/**
 * Why a stored `queued` job cannot run after a restart, or `undefined` when it can: its stored
 * plan, draft or task was unreadable (`notResumable`), or the plan or task it needs is missing.
 */
export function cannotRunReason(job: Job): string | undefined {
  if (job.notResumable !== undefined) return job.notResumable.reason;
  if (job.kind === "plan" && job.plan === undefined) return "it has no plan";
  if (job.kind === "pluginTask" && job.task === undefined) return "it has no task";
  return undefined;
}

function exitError(exit: Extract<WorkerEvent, { type: "exited" }>): DomainError {
  const details = { exitCode: exit.exitCode, signal: exit.signal };
  switch (exit.reason) {
    case "unresponsive":
      return domainError("WORKER_UNRESPONSIVE", "The worker stopped responding and was killed", details);
    case "protocolError":
      return domainError("PROTOCOL_ERROR", "The worker sent an invalid message and was killed", details);
    case "killedAfterCancel":
    case "crashed":
    case "completed":
      return domainError("WORKER_CRASHED", "The worker ended without a result", details);
  }
}

/** Room a lane offers: the coordinator's limits, as far as the lanes need them. */
export interface LaneLimits {
  readonly maxConcurrent: number;
  readonly maxConcurrentPerRoot: number;
  readonly fastLaneSlots: number;
}

/** A job that holds a slot: its lane and the roots it touches. */
export interface Slot {
  readonly lane: Lane;
  readonly roots: ReadonlySet<string>;
}

/**
 * Whether a job of `lane` touching `roots` may start next to the `running` ones: the fast lane has
 * its own slots; the normal lane has a global limit and a limit per root.
 */
export function hasRoom(
  lane: Lane,
  roots: ReadonlySet<string>,
  running: Iterable<Slot>,
  limits: LaneLimits,
): boolean {
  const inLane = [...running].filter((slot) => slot.lane === lane);
  if (lane === "fast") return inLane.length < limits.fastLaneSlots;
  return (
    inLane.length < limits.maxConcurrent &&
    [...roots].every(
      (root) => inLane.filter((slot) => slot.roots.has(root)).length < limits.maxConcurrentPerRoot,
    )
  );
}

/**
 * The status a job ends in when its worker exits, from its status (`cancelling` or not), the
 * result the worker reported (if any) and how the process ended, with the error of a failure.
 */
export function outcomeOf(
  job: Job,
  result: Extract<WorkerEvent, { type: "result" }> | undefined,
  exit: Extract<WorkerEvent, { type: "exited" }>,
): { readonly to: JobStatus; readonly error?: DomainError } {
  const cancelling = job.status === "cancelling";
  if (result === undefined) {
    return exit.reason === "killedAfterCancel" && cancelling
      ? { to: "cancelled" }
      : { to: "failed", error: exitError(exit) };
  }
  switch (result.status) {
    case "succeeded":
      // A job that finished before its cancel took effect counts as cancelled (decisions log).
      return { to: cancelling ? "cancelled" : "succeeded" };
    case "cancelled":
      return cancelling
        ? { to: "cancelled" }
        : { to: "failed", error: domainError("CANCELLED", "The worker stopped without a cancel request") };
    case "failed":
      return {
        to: "failed",
        error:
          result.error ?? domainError("WORKER_CRASHED", "The worker reported a failure without a reason"),
      };
  }
}

/** Why `answer` cannot answer `question` of job `id`, or `undefined` when it fits. */
export function answerProblem(id: JobId, question: JobQuestion, answer: JobAnswer): DomainError | undefined {
  if (question.questionId !== answer.questionId) {
    return domainError("VALIDATION_ERROR", "The answer is for another question", {
      jobId: id,
      questionId: answer.questionId,
    });
  }
  return answerFits(question, answer)
    ? undefined
    : domainError("VALIDATION_ERROR", "The answer does not fit the question", {
        jobId: id,
        questionId: answer.questionId,
      });
}
