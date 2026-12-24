import {
  type DomainError,
  domainError,
  err,
  type IntendedStep,
  isTerminal,
  type Job,
  type JobId,
  type JobStep,
  ok,
  type RecordedStep,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { JobReport } from "../plugins.ts";
import type {
  JobListFilter,
  JobLogEntry,
  JobRepository,
  LeftFiles,
  RecordedStepPage,
  RecordedStepPageRequest,
} from "../ports/job-repository.ts";
import type { RecordedStepSource } from "../ports/worker-pool.ts";

const MAX_LOGS_PER_JOB = 1000;

export class InMemoryJobRepository implements JobRepository {
  readonly #jobs = new Map<JobId, Job>();
  readonly #steps = new Map<JobId, Map<StepRef, JobStep | IntendedStep>>();
  readonly #logs = new Map<JobId, JobLogEntry[]>();
  readonly #left = new Map<JobId, readonly VfsPath[]>();
  readonly #reports = new Map<JobId, JobReport>();

  async save(job: Job): Promise<Result<void, DomainError>> {
    this.#jobs.set(job.id, job);
    return ok();
  }

  async get(id: JobId): Promise<Result<Job, DomainError>> {
    const job = this.#jobs.get(id);
    return job === undefined ? err(domainError("NOT_FOUND", "Job not found", { jobId: id })) : ok(job);
  }

  async list(filter: JobListFilter): Promise<Result<readonly Job[], DomainError>> {
    const jobs = [...this.#jobs.values()]
      .filter((job) => filter.owner === "all" || job.ownerId === filter.owner.id)
      .filter((job) => filter.statuses === undefined || filter.statuses.includes(job.status))
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    return ok(filter.limit === undefined ? jobs : jobs.slice(0, filter.limit));
  }

  async saveSteps(jobId: JobId, steps: readonly JobStep[]): Promise<Result<void, DomainError>> {
    return this.#record(jobId, steps);
  }

  async saveIntents(jobId: JobId, steps: readonly IntendedStep[]): Promise<Result<void, DomainError>> {
    return this.#record(jobId, steps);
  }

  #record(jobId: JobId, steps: readonly (JobStep | IntendedStep)[]): Result<void, DomainError> {
    const byRef = this.#steps.get(jobId) ?? new Map<StepRef, JobStep | IntendedStep>();
    for (const step of steps) {
      const before = byRef.get(step.ref);
      // A failed step keeps what it was about to do.
      const failed = "status" in step && step.status === "failed";
      byRef.set(step.ref, failed && before !== undefined && "intent" in before ? before : step);
    }
    this.#steps.set(jobId, byRef);
    return ok();
  }

  async recordedSteps(
    jobId: JobId,
    page: RecordedStepPageRequest,
  ): Promise<Result<RecordedStepPage, DomainError>> {
    const { after } = page;
    const steps = [...(this.#steps.get(jobId)?.values() ?? [])]
      .flatMap((step): RecordedStep[] => {
        if ("intent" in step)
          return [{ ref: step.ref, status: "started", target: step.target, intent: step.intent }];
        return step.status === "failed" ? [] : [{ ref: step.ref, status: step.status }];
      })
      .filter((step) => after === undefined || step.ref > after)
      .sort((a, b) => (a.ref < b.ref ? -1 : 1));
    return ok({ steps: steps.slice(0, page.limit), more: steps.length > page.limit });
  }

  async copyRecordedSteps(from: JobId, to: JobId): Promise<Result<void, DomainError>> {
    return this.#record(
      to,
      this.stepsOf(from).filter((step) => "intent" in step || step.status !== "failed"),
    );
  }

  async appendLogs(jobId: JobId, entries: readonly JobLogEntry[]): Promise<Result<void, DomainError>> {
    const logs = [...(this.#logs.get(jobId) ?? []), ...entries];
    this.#logs.set(jobId, logs.slice(-MAX_LOGS_PER_JOB));
    return ok();
  }

  async saveReport(jobId: JobId, report: JobReport): Promise<Result<void, DomainError>> {
    this.#reports.set(jobId, report);
    return ok();
  }

  async report(jobId: JobId): Promise<Result<JobReport, DomainError>> {
    const report = this.#reports.get(jobId);
    return report === undefined
      ? err(domainError("NOT_FOUND", "The job has no report", { jobId }))
      : ok(report);
  }

  async saveLeftFiles({ jobId, files }: LeftFiles): Promise<Result<void, DomainError>> {
    this.#left.set(jobId, files);
    return ok();
  }

  async leftFiles(): Promise<Result<readonly LeftFiles[], DomainError>> {
    return ok([...this.#left].map(([jobId, files]) => ({ jobId, files })));
  }

  async forgetLeftFiles(jobIds: readonly JobId[]): Promise<Result<void, DomainError>> {
    for (const id of jobIds) this.#left.delete(id);
    return ok();
  }

  async delete(id: JobId): Promise<Result<void, DomainError>> {
    this.#reports.delete(id);
    if (!this.#jobs.delete(id)) {
      return err(domainError("NOT_FOUND", "Job not found", { jobId: id }));
    }
    this.#steps.delete(id);
    this.#logs.delete(id);
    return ok();
  }

  async prune(options: { readonly finishedBefore: number }): Promise<Result<number, DomainError>> {
    let removed = 0;
    for (const job of [...this.#jobs.values()]) {
      const finishedOld =
        isTerminal(job.status) && job.finishedAt !== undefined && job.finishedAt < options.finishedBefore;
      if (finishedOld) {
        await this.delete(job.id);
        removed += 1;
      }
    }
    return ok(removed);
  }

  /** Test helper: what is recorded of a job's steps, those begun as their intents. */
  stepsOf(jobId: JobId): readonly (JobStep | IntendedStep)[] {
    return [...(this.#steps.get(jobId)?.values() ?? [])];
  }

  /** Test helper: log lines of a job. */
  logsOf(jobId: JobId): readonly JobLogEntry[] {
    return this.#logs.get(jobId) ?? [];
  }
}

/** Recorded steps for a worker in tests: pages of done steps with these refs, in keyset order. */
export function recordedStepsOf(refs: Iterable<StepRef>): RecordedStepSource {
  const sorted = [...new Set(refs)].sort((a, b) => (a < b ? -1 : 1));
  return {
    page: async ({ after, limit }) => {
      const rest = after === undefined ? sorted : sorted.filter((ref) => ref > after);
      const steps = rest.slice(0, limit).map((ref) => ({ ref, status: "done" as const }));
      return ok({ steps, more: rest.length > limit });
    },
  };
}
