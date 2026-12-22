import {
  type ConflictPolicy,
  type DomainError,
  type JobId,
  materializeTemplate,
  ok,
  type PlanId,
  type PlanTemplateDraft,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import { type DraftJob, ownDraft, pasteTransfer } from "./drafts.ts";
import type { JobDeps, JobView } from "./job-deps.ts";
import { checkedPlan } from "./plan-checks.ts";

/**
 * Start on a job that waits for it (ADR-0027, `POST /jobs/drafts/:id/start`): one entry for every
 * kind of draft. A clipboard draft is pasted into `targetDir` (`pasteTransfer`, with
 * `conflictPolicy`, `ask` when absent). A plan template becomes its plugin's plan with the outputs
 * below `targetDir`, checked like any plugin plan (write access there, the plugin's operations,
 * inputs still there) and run at once without a preview, with the template's own conflict policy:
 * the user chose the operation, Start says where. Every draft is used up by its first start: the
 * job keeps its id.
 */
export class StartDraft {
  readonly #deps: JobDeps;

  constructor(deps: JobDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    id: JobId,
    request: { readonly targetDir: VfsPath; readonly conflictPolicy?: ConflictPolicy },
  ): Promise<Result<JobView, DomainError>> {
    const draft = await ownDraft(this.#deps, identity, id);
    if (!draft.ok) return draft;
    const job = draft.value;
    if (job.draft.kind === "transfer") {
      return pasteTransfer(this.#deps, identity, job as DraftJob<typeof job.draft>, {
        targetDir: request.targetDir,
        conflictPolicy: request.conflictPolicy ?? "ask",
      });
    }
    return this.#startTemplate(identity, job as DraftJob<PlanTemplateDraft>, request.targetDir);
  }

  async #startTemplate(
    identity: UserIdentity,
    draft: DraftJob<PlanTemplateDraft>,
    targetDir: VfsPath,
  ): Promise<Result<JobView, DomainError>> {
    // The job keeps the draft's id, and its plan the same id, like a pasted clipboard draft.
    const plan = materializeTemplate(draft.draft, draft.id as string as PlanId, targetDir);
    const checked = await checkedPlan(this.#deps, identity, plan);
    if (!checked.ok) return checked;
    const started = await this.#deps.scheduler.consumeDraft(draft, checked.value);
    return started.ok ? ok({ job: started.value }) : started;
  }
}
