import { type DomainError, domainError } from "./errors.ts";
import type { JobId, UserId } from "./ids.ts";
import { INITIAL_PROGRESS, type Job } from "./job.ts";
import { transitionJob } from "./job-state-machine.ts";
import type { Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { VfsPath } from "./vfs-path.ts";

/** A queued job executing a plan. */
export function createPlanJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly plan: Plan;
  readonly now: number;
}): Job {
  return {
    id: input.id,
    kind: "plan",
    status: "queued",
    ownerId: input.ownerId,
    label: input.plan.title,
    plan: input.plan,
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: 1,
  };
}

/** A clipboard draft: sources known, no target yet. */
export function createDraftJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly mode: "copy" | "cut";
  readonly sources: readonly VfsPath[];
  readonly now: number;
}): Result<Job, DomainError> {
  if (input.sources.length === 0) {
    return err(domainError("VALIDATION_ERROR", "A clipboard draft needs at least one item"));
  }
  return ok({
    id: input.id,
    kind: "plan",
    status: "draft",
    ownerId: input.ownerId,
    label: `${input.mode === "copy" ? "Copy" : "Cut"} ${input.sources.length} item(s)`,
    draft: { mode: input.mode, sources: dedupe(input.sources) },
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: 1,
  });
}

/** Adds sources to a draft, ignoring ones already present. */
export function addToDraft(job: Job, sources: readonly VfsPath[]): Result<Job, DomainError> {
  if (job.status !== "draft" || job.draft === undefined) {
    return err(domainError("INVALID_TRANSITION", "Only a draft accepts more items", { jobId: job.id }));
  }
  const merged = dedupe([...job.draft.sources, ...sources]);
  return ok({
    ...job,
    draft: { mode: job.draft.mode, sources: merged },
    label: `${job.draft.mode === "copy" ? "Copy" : "Cut"} ${merged.length} item(s)`,
  });
}

/** Pasting a cut draft turns the draft itself into the queued job that executes `plan`. */
export function consumeCutDraft(job: Job, plan: Plan, now: number): Result<Job, DomainError> {
  if (job.draft?.mode !== "cut") {
    return err(domainError("VALIDATION_ERROR", "Only a cut draft is consumed by pasting", { jobId: job.id }));
  }
  const queued = transitionJob(job, "queued", { now });
  if (!queued.ok) {
    return queued;
  }
  return ok({ ...queued.value, plan, label: plan.title });
}

function dedupe(paths: readonly VfsPath[]): readonly VfsPath[] {
  const seen = new Set<string>();
  return paths.filter((path) => {
    const key = path.toString();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
