import { type DomainError, domainError } from "./errors.ts";
import type { JobId, UserId } from "./ids.ts";
import { INITIAL_PROGRESS, type Job, type JobTask } from "./job.ts";
import { draftLabel, type JobLabel, planLabel } from "./job-label.ts";
import { transitionJob } from "./job-state-machine.ts";
import { pathKey } from "./path-key.ts";
import type { Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { RootKey, VfsPath } from "./vfs-path.ts";

/**
 * A queued job executing a plan, labelled with what the plan does (`planLabel`) unless `label` is
 * given (a retry keeps the label of the job it retries).
 */
export function createPlanJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly plan: Plan;
  readonly now: number;
  readonly label?: JobLabel;
  /** Above 1 when it goes on after another job's steps (a retry). */
  readonly attempt?: number;
}): Job {
  return {
    id: input.id,
    kind: "plan",
    status: "queued",
    ownerId: input.ownerId,
    label: input.label ?? planLabel(input.plan),
    plan: input.plan,
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: input.attempt ?? 1,
  };
}

/**
 * Most sources a clipboard draft holds, after duplicates are dropped. Equal to the contract's
 * `MAX_PLAN_SOURCES` (a test in `apps/server` checks it), so a paste never builds a plan larger
 * than `POST /plans/transfer` accepts, and a draft stays small enough for job events.
 */
export const MAX_DRAFT_SOURCES = 50_000;

/** A new `queued` plugin task job (brief 8.1): it runs the plugin's task in a sandbox process. */
export function createPluginTaskJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly task: JobTask;
  readonly label: JobLabel;
  readonly now: number;
}): Job {
  return {
    id: input.id,
    kind: "pluginTask",
    status: "queued",
    ownerId: input.ownerId,
    label: input.label,
    task: input.task,
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: 1,
  };
}

export function createDraftJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly mode: "copy" | "cut";
  readonly sources: readonly VfsPath[];
  readonly now: number;
  /** Case sensitivity of each root, so `A` and `a` count as one item on case-insensitive roots. */
  readonly isCaseSensitive: (rootKey: RootKey) => boolean;
}): Result<Job, DomainError> {
  if (input.sources.length === 0) {
    return err(domainError("VALIDATION_ERROR", "A clipboard draft needs at least one item"));
  }
  const sources = dedupe(input.sources, input.isCaseSensitive);
  if (sources.length > MAX_DRAFT_SOURCES) return tooManySources(sources.length);
  return ok({
    id: input.id,
    kind: "plan",
    status: "draft",
    ownerId: input.ownerId,
    label: draftLabel(input.mode, sources),
    draft: { kind: "transfer", mode: input.mode, sources },
    progress: INITIAL_PROGRESS,
    createdAt: input.now,
    attempt: 1,
  });
}

/** Adds sources to a draft, ignoring ones already present (with each root's case sensitivity). */
export function addToDraft(
  job: Job,
  sources: readonly VfsPath[],
  isCaseSensitive: (rootKey: RootKey) => boolean,
): Result<Job, DomainError> {
  if (job.status !== "draft" || job.draft?.kind !== "transfer") {
    return err(
      domainError("INVALID_TRANSITION", "Only a clipboard draft accepts more items", { jobId: job.id }),
    );
  }
  const merged = dedupe([...job.draft.sources, ...sources], isCaseSensitive);
  if (merged.length > MAX_DRAFT_SOURCES) return tooManySources(merged.length);
  return ok({
    ...job,
    draft: { kind: "transfer", mode: job.draft.mode, sources: merged },
    label: draftLabel(job.draft.mode, merged),
  });
}

/**
 * Start (or a paste) turns the job waiting for it into the queued job that executes `plan`, the
 * same job with the same id, for every kind (owner decision 2026-12-21): a copy or cut draft and a
 * plan template are all used up by their first start; whoever wants another copy copies again. A
 * pasted clipboard draft is labelled by its plan (now with the target); a plan template keeps its
 * label.
 */
export function consumeDraft(job: Job, plan: Plan, now: number): Result<Job, DomainError> {
  const draft = job.draft;
  if (draft === undefined) {
    return err(
      domainError("VALIDATION_ERROR", "Only a job waiting for Start can be started", { jobId: job.id }),
    );
  }
  const queued = transitionJob(job, "queued", { now });
  if (!queued.ok) {
    return queued;
  }
  return ok({ ...queued.value, plan, label: draft.kind === "transfer" ? planLabel(plan) : job.label });
}

function tooManySources(count: number): Result<never, DomainError> {
  return err(
    domainError("VALIDATION_ERROR", `A clipboard draft holds at most ${MAX_DRAFT_SOURCES} items`, {
      limit: MAX_DRAFT_SOURCES,
      count,
    }),
  );
}

function dedupe(
  paths: readonly VfsPath[],
  isCaseSensitive: (rootKey: RootKey) => boolean,
): readonly VfsPath[] {
  const seen = new Set<string>();
  return paths.filter((path) => {
    const key = pathKey(path, isCaseSensitive(path.rootKey));
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
