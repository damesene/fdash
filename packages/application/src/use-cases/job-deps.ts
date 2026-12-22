import type { Job } from "@fdash-app/domain";
import type { JobQuestion } from "../jobs.ts";
import type { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { Clock } from "../ports/clock.ts";
import type { IdGenerator } from "../ports/id-generator.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler } from "../ports/job-scheduler.ts";
import type { PlanStore } from "../ports/plan-store.ts";
import type { PluginRegistry } from "../ports/plugin-registry.ts";

/** Dependencies of the plan and job use cases. */
export interface JobDeps {
  readonly resolver: RootResolver;
  readonly access: AccessPolicy;
  readonly plans: PlanStore;
  readonly jobs: JobRepository;
  readonly scheduler: JobScheduler;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Output kinds of plugin operations, for validating `pluginOperation` steps (absent: none known). */
  readonly plugins?: Pick<PluginRegistry, "operations">;
  readonly limits: {
    readonly maxWriteFileBytes: number;
    /** Largest file an upload may write (`uploads.maxFileMegabytes`). */
    readonly maxUploadBytes: number;
  };
}

/** A job as clients see it: the stored record with live progress and the pending question. */
export interface JobView {
  readonly job: Job;
  readonly question?: JobQuestion;
  /** A queued job held because a restart is scheduled ("Waiting for application restart"). */
  readonly holdReason?: "restart";
}
