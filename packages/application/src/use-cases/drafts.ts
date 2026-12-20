import {
  addToDraft,
  buildTransferPlan,
  type ConflictPolicy,
  createDraftJob,
  createPlanJob,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobId,
  ok,
  type PlanId,
  type Result,
  type RootKey,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";
import { checkPlanAccess, checkPlanPaths, validateWithRoots } from "./plan-checks.ts";

/**
 * Clipboard drafts (brief 11.5): Copy or Cut stores the selection as a `draft` job, so it survives
 * reloads and other devices see it through job events. A copy draft can be pasted into any number
 * of folders, each paste a new job; a cut draft becomes the job of its first paste. Clearing a
 * draft is `DiscardJob`.
 */

export type DraftMode = "copy" | "cut";

/** Read access to every source; a cut draft will also remove them, so it needs write access too. */
async function checkSourceAccess(
  deps: Pick<JobDeps, "access">,
  identity: UserIdentity,
  mode: DraftMode,
  sources: readonly VfsPath[],
): Promise<Result<void, DomainError>> {
  const actions = mode === "cut" ? (["read", "write"] as const) : (["read"] as const);
  const results = await Promise.all(
    sources.flatMap((path) =>
      actions.map((action) => deps.access.check(identity, action, { kind: "path", path })),
    ),
  );
  return results.find((result) => !result.ok) ?? ok();
}

/**
 * Case sensitivity of every root the sources are in, so a draft lists `A` and `a` once on a
 * case-insensitive root. An unknown root fails here, not at paste time.
 */
async function caseSensitivity(
  deps: Pick<JobDeps, "resolver">,
  sources: readonly VfsPath[],
): Promise<Result<(rootKey: RootKey) => boolean, DomainError>> {
  const roots = new Map<RootKey, boolean>();
  for (const path of sources) {
    if (path.name === undefined) {
      return err(
        domainError("VALIDATION_ERROR", "A root cannot be copied or moved as an item", {
          path: path.toString(),
        }),
      );
    }
    if (roots.has(path.rootKey)) continue;
    const root = await deps.resolver.root(path);
    if (!root.ok) return root;
    roots.set(path.rootKey, root.value.capabilities.caseSensitive);
  }
  return ok((rootKey) => roots.get(rootKey) ?? true);
}

/** The caller's draft, or `INVALID_TRANSITION` for a job that is not (or no longer) a draft. */
async function ownDraft(
  deps: Pick<JobDeps, "jobs" | "access" | "scheduler">,
  identity: UserIdentity,
  id: JobId,
): Promise<Result<Job & { readonly draft: NonNullable<Job["draft"]> }, DomainError>> {
  const own = await ownJob(deps, identity, id, "control");
  if (!own.ok) return own;
  const { job } = own.value;
  if (job.status !== "draft" || job.draft === undefined) {
    return err(
      domainError("INVALID_TRANSITION", "The job is not a clipboard draft (any more)", {
        jobId: id,
        status: job.status,
      }),
    );
  }
  return ok({ ...job, draft: job.draft });
}

/** Copy or Cut: a new draft holding the sources (duplicates dropped). Nothing is read from disk. */
export class CreateDraft {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    request: { readonly mode: DraftMode; readonly sources: readonly VfsPath[] },
  ): Promise<Result<JobView, DomainError>> {
    const allowed = await checkSourceAccess(this.#deps, identity, request.mode, request.sources);
    if (!allowed.ok) return allowed;
    const isCaseSensitive = await caseSensitivity(this.#deps, request.sources);
    if (!isCaseSensitive.ok) return isCaseSensitive;
    const draft = createDraftJob({
      id: this.#deps.ids.next() as JobId,
      ownerId: identity.id,
      mode: request.mode,
      sources: request.sources,
      now: this.#deps.clock.now(),
      isCaseSensitive: isCaseSensitive.value,
    });
    if (!draft.ok) return draft;
    const created = await this.#deps.scheduler.createDraft(draft.value);
    return created.ok ? ok({ job: created.value }) : created;
  }
}

/** "Add to existing": appends sources to a draft, ignoring ones it already holds. */
export class AddToDraft {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    id: JobId,
    sources: readonly VfsPath[],
  ): Promise<Result<JobView, DomainError>> {
    const draft = await ownDraft(this.#deps, identity, id);
    if (!draft.ok) return draft;
    const allowed = await checkSourceAccess(this.#deps, identity, draft.value.draft.mode, sources);
    if (!allowed.ok) return allowed;
    const isCaseSensitive = await caseSensitivity(this.#deps, [...draft.value.draft.sources, ...sources]);
    if (!isCaseSensitive.ok) return isCaseSensitive;
    const updated = await this.#deps.scheduler.updateDraft(id, (current) =>
      addToDraft(current, sources, isCaseSensitive.value),
    );
    return updated.ok ? ok({ job: updated.value }) : updated;
  }
}

/**
 * Paste: the draft's sources become a copy (copy draft) or move (cut draft) plan into `targetDir`,
 * checked like a plan from `POST /plans/transfer` and run at once. A copy draft stays and the paste
 * is a new job; a cut draft becomes the job itself, so a second paste of it is
 * `INVALID_TRANSITION`. A paste that fails its checks leaves the draft as it was.
 */
export class PasteDraft {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    id: JobId,
    request: { readonly targetDir: VfsPath; readonly conflictPolicy: ConflictPolicy },
  ): Promise<Result<JobView, DomainError>> {
    const draft = await ownDraft(this.#deps, identity, id);
    if (!draft.ok) return draft;
    const { mode, sources } = draft.value.draft;
    // A cut draft's job keeps the draft's id, and its plan takes the same id like submitted plans.
    const planId = (mode === "cut" ? id : this.#deps.ids.next()) as PlanId;
    const built = buildTransferPlan({
      id: planId,
      kind: mode === "cut" ? "move" : "copy",
      sources,
      targetDir: request.targetDir,
      conflictPolicy: request.conflictPolicy,
    });
    if (!built.ok) return built;
    const access = await checkPlanAccess(this.#deps, identity, built.value);
    if (!access.ok) return access;
    const valid = await validateWithRoots(this.#deps, built.value);
    if (!valid.ok) return valid;
    const paths = await checkPlanPaths(this.#deps, valid.value);
    if (!paths.ok) return paths;
    const job =
      mode === "cut"
        ? await this.#deps.scheduler.consumeDraft(draft.value, valid.value)
        : await this.#deps.scheduler.submit(
            createPlanJob({
              id: planId as string as JobId,
              ownerId: identity.id,
              plan: valid.value,
              now: this.#deps.clock.now(),
            }),
          );
    return job.ok ? ok({ job: job.value }) : job;
  }
}
