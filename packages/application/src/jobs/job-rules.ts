import {
  canTransition,
  type DomainError,
  domainError,
  type Job,
  type JobStatus,
  operationSources,
  operationWrites,
  type Result,
  transitionJob,
} from "@fdash/domain";
import type { WorkerEvent } from "../ports/worker-pool.ts";

/** Pure rules of the `JobCoordinator`: lanes, roots, transitions and worker exit errors. */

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

export function exitError(exit: Extract<WorkerEvent, { type: "exited" }>): DomainError {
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
