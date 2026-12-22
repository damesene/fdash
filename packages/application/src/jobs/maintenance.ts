import type { Clock } from "../ports/clock.ts";
import type { DownloadScheduler } from "../ports/download-scheduler.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler } from "../ports/job-scheduler.ts";
import type { Logger } from "../ports/logger.ts";
import type { PlanStore } from "../ports/plan-store.ts";
import type { UploadScheduler } from "../ports/upload-scheduler.ts";
import { DOWNLOAD_CLAIM_MS } from "./download-jobs.ts";

/**
 * An upload whose next file has not begun for this long fails (ADR-0029): the browser that sends
 * it is gone (a tab closed between two files, or before the first).
 */
export const UPLOAD_IDLE_MS = 10 * 60 * 1000;

export interface MaintenanceDeps {
  readonly plans: PlanStore;
  readonly jobs: JobRepository;
  /** Expires drafts on the coordinator's chain, which announces each removal (principle 13). */
  readonly scheduler: Pick<JobScheduler, "expireDrafts">;
  /** Fails stalled uploads on the coordinator's chain (ADR-0029). */
  readonly uploads: Pick<UploadScheduler, "expireStalledUploads">;
  /** Fails downloads their browser never fetched, on the coordinator's chain (ADR-0033). */
  readonly downloads: Pick<DownloadScheduler, "expireUnclaimedDownloads">;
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
  /** Finished jobs past their retention. */
  readonly prunedJobs: number;
  readonly expiredDrafts: number;
  /** Uploads that waited for their next file longer than {@link UPLOAD_IDLE_MS}. */
  readonly stalledUploads: number;
  /** Downloads not fetched within {@link DOWNLOAD_CLAIM_MS}. */
  readonly unclaimedDownloads: number;
}

/**
 * Housekeeping of stored state (brief 10.3, 10.4): removes expired pending plans, prunes finished
 * jobs, expires old drafts, fails uploads whose browser stopped sending and downloads it never
 * fetched. Queued, active and interrupted jobs are never pruned (the
 * repository's `prune` touches only finished jobs). Drafts go through the scheduler, so their
 * clients hear `job.removed` and no draft change in flight saves an expired draft again. The
 * composition root runs it at startup and periodically; it needs no identity, because it acts for
 * nobody.
 */
export class Maintenance {
  readonly #deps: MaintenanceDeps;

  constructor(deps: MaintenanceDeps) {
    this.#deps = deps;
  }

  async run(): Promise<MaintenanceReport> {
    const now = this.#deps.clock.now();
    const expiredPlans = await this.#deps.plans.sweep(now);
    const pruned = await this.#deps.jobs.prune({ finishedBefore: now - this.#deps.jobRetentionMs });
    if (!pruned.ok) this.#deps.logger.error("Cannot prune old jobs", { error: pruned.error });
    const drafts = await this.#deps.scheduler.expireDrafts(now - this.#deps.draftExpiryMs);
    if (!drafts.ok) this.#deps.logger.error("Cannot expire old drafts", { error: drafts.error });
    const stalled = await this.#deps.uploads.expireStalledUploads(now - UPLOAD_IDLE_MS);
    if (!stalled.ok) this.#deps.logger.error("Cannot expire stalled uploads", { error: stalled.error });
    const unclaimed = await this.#deps.downloads.expireUnclaimedDownloads(now - DOWNLOAD_CLAIM_MS);
    if (!unclaimed.ok) {
      this.#deps.logger.error("Cannot expire unclaimed downloads", { error: unclaimed.error });
    }
    const report = {
      expiredPlans,
      prunedJobs: pruned.ok ? pruned.value : 0,
      expiredDrafts: drafts.ok ? drafts.value : 0,
      stalledUploads: stalled.ok ? stalled.value : 0,
      unclaimedDownloads: unclaimed.ok ? unclaimed.value : 0,
    };
    if (Object.values(report).some((count) => count > 0)) {
      this.#deps.logger.info("Maintenance done", report);
    }
    return report;
  }
}
