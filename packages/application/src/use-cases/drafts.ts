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
  type JobDraft,
  type JobId,
  ok,
  type PlanId,
  type Result,
  type RootKey,
  type TransferDraft,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";
import type { JobDeps, JobView } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";
import { checkedPlan } from "./plan-checks.ts";

/**
 * Clipboard drafts (brief 11.5): Copy or Cut stores the selection as a `draft` job (kind
 * `transfer`), so it survives reloads and other devices see it through job events. A copy draft can be pasted into any number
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

/** What a draft needs to know about the root of each of its sources. */
interface SourceRoot {
  readonly caseSensitive: boolean;
  readonly writable: boolean;
}

type SourceRoots = ReadonlyMap<RootKey, SourceRoot>;

/**
 * Resolves the roots of `sources` not in `known` yet: their case sensitivity, so a draft lists `A`
 * and `a` once on a case-insensitive root, and whether they are writable, so a cut is refused on a
 * read-only root. An unknown root fails here, not at paste time. Nothing is read from disk.
 */
async function resolveSourceRoots(
  deps: Pick<JobDeps, "resolver">,
  sources: readonly VfsPath[],
  known: SourceRoots = new Map(),
): Promise<Result<SourceRoots, DomainError>> {
  const roots = new Map(known);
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
    const { caseSensitive, writable } = root.value.capabilities;
    roots.set(path.rootKey, { caseSensitive, writable });
  }
  return ok(roots);
}

/** A cut removes its sources, so every one must be on a writable root (checked at Cut, not Paste). */
function checkCutWritable(
  mode: DraftMode,
  sources: readonly VfsPath[],
  roots: SourceRoots,
): Result<void, DomainError> {
  if (mode !== "cut") return ok();
  const readOnly = sources.find((path) => roots.get(path.rootKey)?.writable !== true);
  return readOnly === undefined
    ? ok()
    : err(
        domainError("ROOT_READ_ONLY", "Items on a read-only root cannot be cut; copy them instead", {
          path: readOnly.toString(),
        }),
      );
}

/** Case sensitivity per root for the domain's dedupe; every root asked for is in `roots`. */
const caseRule =
  (roots: SourceRoots) =>
  (rootKey: RootKey): boolean =>
    roots.get(rootKey)?.caseSensitive ?? true;

/** Rounds of `AddToDraft` that find roots another addition brought in meanwhile, before giving up. */
const MAX_ADD_ROUNDS = 3;

/** A job waiting for Start with what it holds. */
export type DraftJob<D extends JobDraft = JobDraft> = Job & { readonly draft: D };

/**
 * The caller's job waiting for Start (any kind with `kind` undefined, else that kind), or
 * `INVALID_TRANSITION` for a job that is not (or no longer) such a draft.
 */
export async function ownDraft<K extends JobDraft["kind"]>(
  deps: Pick<JobDeps, "jobs" | "access" | "scheduler">,
  identity: UserIdentity,
  id: JobId,
  kind?: K,
): Promise<Result<DraftJob<Extract<JobDraft, { readonly kind: K }>>, DomainError>> {
  const own = await ownJob(deps, identity, id, "control");
  if (!own.ok) return own;
  const { job } = own.value;
  if (job.status !== "draft" || job.draft === undefined || (kind !== undefined && job.draft.kind !== kind)) {
    return err(
      domainError(
        "INVALID_TRANSITION",
        kind === "transfer"
          ? "The job is not a clipboard draft (any more)"
          : "The job is not waiting for Start (any more)",
        { jobId: id, status: job.status },
      ),
    );
  }
  return ok(job as DraftJob<Extract<JobDraft, { readonly kind: K }>>);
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
    const roots = await resolveSourceRoots(this.#deps, request.sources);
    if (!roots.ok) return roots;
    const writable = checkCutWritable(request.mode, request.sources, roots.value);
    if (!writable.ok) return writable;
    const draft = createDraftJob({
      id: this.#deps.ids.next() as JobId,
      ownerId: identity.id,
      mode: request.mode,
      sources: request.sources,
      now: this.#deps.clock.now(),
      isCaseSensitive: caseRule(roots.value),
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
    const draft = await ownDraft(this.#deps, identity, id, "transfer");
    if (!draft.ok) return draft;
    const { mode } = draft.value.draft;
    const allowed = await checkSourceAccess(this.#deps, identity, mode, sources);
    if (!allowed.ok) return allowed;
    let roots = await resolveSourceRoots(this.#deps, [...draft.value.draft.sources, ...sources]);
    if (!roots.ok) return roots;
    const writable = checkCutWritable(mode, sources, roots.value);
    if (!writable.ok) return writable;
    // The change runs on the draft as it is then, which another addition may have given sources on
    // roots resolved by nobody here. Resolving takes I/O, which must not run inside the scheduler's
    // chain, so such a change gives up, the new roots are resolved and the change is tried again.
    for (let round = 1; ; round += 1) {
      const known = roots.value;
      let unknown: readonly VfsPath[] = [];
      const updated = await this.#deps.scheduler.updateDraft(id, (current) => {
        const held = current.draft?.kind === "transfer" ? current.draft.sources : [];
        unknown = held.filter((path) => !known.has(path.rootKey));
        if (unknown.length > 0) {
          return err(domainError("CONFLICT", "The clipboard changed meanwhile; add the items again"));
        }
        return addToDraft(current, sources, caseRule(known));
      });
      if (updated.ok) return ok({ job: updated.value });
      if (unknown.length === 0 || round === MAX_ADD_ROUNDS) return updated;
      roots = await resolveSourceRoots(this.#deps, unknown, known);
      if (!roots.ok) return roots;
    }
  }
}

/**
 * Paste: the draft's sources become a copy (copy draft) or move (cut draft) plan into `targetDir`,
 * checked like a plan from `POST /plans/transfer` and run at once. A copy draft stays and the paste
 * is a new job; a cut draft becomes the job itself, so a second paste of it is
 * `INVALID_TRANSITION`. A paste that fails its checks leaves the draft as it was.
 */
export async function pasteTransfer(
  deps: JobDeps,
  identity: UserIdentity,
  draft: DraftJob<TransferDraft>,
  request: { readonly targetDir: VfsPath; readonly conflictPolicy: ConflictPolicy },
): Promise<Result<JobView, DomainError>> {
  const { mode, sources } = draft.draft;
  // A cut draft's job keeps the draft's id, and its plan takes the same id like submitted plans.
  const planId = (mode === "cut" ? draft.id : deps.ids.next()) as PlanId;
  const built = buildTransferPlan({
    id: planId,
    kind: mode === "cut" ? "move" : "copy",
    sources,
    targetDir: request.targetDir,
    conflictPolicy: request.conflictPolicy,
  });
  if (!built.ok) return built;
  const checked = await checkedPlan(deps, identity, built.value);
  if (!checked.ok) return checked;
  const job =
    mode === "cut"
      ? await deps.scheduler.consumeDraft(draft, checked.value)
      : await deps.scheduler.submit(
          createPlanJob({
            id: planId as string as JobId,
            ownerId: identity.id,
            plan: checked.value,
            now: deps.clock.now(),
          }),
        );
  return job.ok ? ok({ job: job.value }) : job;
}

/** `POST /jobs/drafts/:id/paste`: {@link pasteTransfer} of a clipboard draft. */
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
    const draft = await ownDraft(this.#deps, identity, id, "transfer");
    if (!draft.ok) return draft;
    return pasteTransfer(this.#deps, identity, draft.value, request);
  }
}
