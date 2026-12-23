import {
  type DomainError,
  domainError,
  err,
  isTerminal,
  type Job,
  type JobId,
  type JobStep,
  ok,
  type Result,
  type StepRef,
} from "@fdash-app/domain";
import type { JobReport } from "../plugins.ts";
import type {
  JobListFilter,
  JobLogEntry,
  JobRepository,
  StepRefPage,
  StepRefPageRequest,
} from "../ports/job-repository.ts";
import type { CompletedStepSource } from "../ports/worker-pool.ts";

const MAX_LOGS_PER_JOB = 1000;

export class InMemoryJobRepository implements JobRepository {
  readonly #jobs = new Map<JobId, Job>();
  readonly #steps = new Map<JobId, Map<StepRef, JobStep>>();
  readonly #logs = new Map<JobId, JobLogEntry[]>();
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
    const byRef = this.#steps.get(jobId) ?? new Map<StepRef, JobStep>();
    for (const step of steps) {
      byRef.set(step.ref, step);
    }
    this.#steps.set(jobId, byRef);
    return ok();
  }

  async completedStepRefs(jobId: JobId, page: StepRefPageRequest): Promise<Result<StepRefPage, DomainError>> {
    const { after } = page;
    const refs = [...(this.#steps.get(jobId)?.values() ?? [])]
      .filter((step) => step.status !== "failed" && (after === undefined || step.ref > after))
      .map((step) => step.ref)
      .sort((a, b) => (a < b ? -1 : 1));
    return ok({ refs: refs.slice(0, page.limit), more: refs.length > page.limit });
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

  /** Test helper: log lines of a job. */
  logsOf(jobId: JobId): readonly JobLogEntry[] {
    return this.#logs.get(jobId) ?? [];
  }
}

/** Completed step refs for a worker in tests: pages of `refs` in keyset order. */
export function completedStepsOf(refs: Iterable<StepRef>): CompletedStepSource {
  const sorted = [...new Set(refs)].sort((a, b) => (a < b ? -1 : 1));
  return {
    page: async ({ after, limit }) => {
      const rest = after === undefined ? sorted : sorted.filter((ref) => ref > after);
      return ok({ refs: rest.slice(0, limit), more: rest.length > limit });
    },
  };
}
