import type { Clock } from "../ports/clock.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { Logger } from "../ports/logger.ts";
import type { PlanStore } from "../ports/plan-store.ts";

export interface MaintenanceDeps {
  readonly plans: PlanStore;
  readonly jobs: JobRepository;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Finished jobs are removed this long after they finished (`jobs.retentionDays`). */
  readonly jobRetentionMs: number;
  /** Drafts are removed this long after they were created (`jobs.draftExpiryHours`). */
  readonly draftExpiryMs: number;
}

/** What one maintenance run removed. */
export interface MaintenanceReport {
  readonly expiredPlans: number;
  readonly prunedJobs: number;
}

/**
 * Housekeeping of stored state (brief 10.3, 10.4): removes expired pending plans and prunes finished
 * jobs and old drafts. Queued, active and interrupted jobs are never pruned (the repository's
 * `prune` touches only finished jobs and drafts). The composition root runs it at startup and
 * periodically; it needs no identity, because it acts for nobody.
 */
export class Maintenance {
  readonly #deps: MaintenanceDeps;

  constructor(deps: MaintenanceDeps) {
    this.#deps = deps;
  }

  async run(): Promise<MaintenanceReport> {
    const now = this.#deps.clock.now();
    const expiredPlans = await this.#deps.plans.sweep(now);
    const pruned = await this.#deps.jobs.prune({
      finishedBefore: now - this.#deps.jobRetentionMs,
      draftsCreatedBefore: now - this.#deps.draftExpiryMs,
    });
    if (!pruned.ok) this.#deps.logger.error("Cannot prune old jobs", { error: pruned.error });
    const report = { expiredPlans, prunedJobs: pruned.ok ? pruned.value : 0 };
    if (report.expiredPlans > 0 || report.prunedJobs > 0) this.#deps.logger.info("Maintenance done", report);
    return report;
  }
}
