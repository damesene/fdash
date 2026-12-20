import type { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import { GetRoot } from "./get-root.ts";
import { GetSettings } from "./get-settings.ts";
import { AnswerJob, CancelJob, DiscardJob, ResumeJob } from "./job-control.ts";
import type { JobDeps } from "./job-deps.ts";
import { GetJob, ListJobs } from "./job-queries.ts";
import { ListDirectory } from "./list-directory.ts";
import { ListRoots } from "./list-roots.ts";
import { DiscardPlan, GetPlan } from "./pending-plans.ts";
import { PreparePlan } from "./prepare-plan.ts";
import { ReadContent } from "./read-content.ts";
import { StatEntry } from "./stat-entry.ts";
import { SubmitPlan } from "./submit-plan.ts";
import { UpdateSettings } from "./update-settings.ts";
import { UploadFile } from "./upload-file.ts";

export interface UseCaseDeps extends JobDeps {
  readonly roots: RootRegistry;
  /** Resolves any path, mounts included, to its provider. */
  readonly resolver: RootResolver;
  readonly access: AccessPolicy;
  readonly settings: UserSettingsRepository;
  readonly events: EventPublisher;
}

/**
 * Every use case of the core, built from the same dependencies. Transports reach use cases only
 * through this object, and the access test iterates over it, so a new use case cannot be added
 * without proving it asks the `AccessPolicy`.
 */
export function createUseCases(deps: UseCaseDeps) {
  return {
    listRoots: new ListRoots(deps),
    getRoot: new GetRoot(deps),
    listDirectory: new ListDirectory(deps),
    statEntry: new StatEntry(deps),
    readContent: new ReadContent(deps),
    getSettings: new GetSettings(deps),
    updateSettings: new UpdateSettings(deps),
    preparePlan: new PreparePlan(deps),
    getPlan: new GetPlan(deps),
    discardPlan: new DiscardPlan(deps),
    submitPlan: new SubmitPlan(deps),
    listJobs: new ListJobs(deps),
    getJob: new GetJob(deps),
    cancelJob: new CancelJob(deps),
    answerJob: new AnswerJob(deps),
    resumeJob: new ResumeJob(deps),
    discardJob: new DiscardJob(deps),
    uploadFile: new UploadFile(deps),
  } as const;
}

export type UseCases = ReturnType<typeof createUseCases>;
