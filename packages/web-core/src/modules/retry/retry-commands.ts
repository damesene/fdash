/**
 * Retry (owner decisions 2026-12-21): on a failed chip of the jobs bar, its row in the jobs list
 * and its outcome card. An interrupted job is resumed (the same job, its finished steps skipped);
 * a failed one runs again as a new job from its plan (the failed one stays in the history).
 */
import type { JobDto } from "@fdash-app/contracts";
import type { BrowseContext } from "../../commands/browse-context.ts";
import type { Command } from "../../commands/command-registry.ts";
import { canResume } from "../../jobs/job-list.ts";

/**
 * A failed job the core can run again as a new job (`POST /jobs/:id/retry`): one that ran a plan
 * and was not retried yet (a retried job stays in the list, the bar shows its retry).
 */
export function canRetry(job: JobDto): boolean {
  return job.status === "failed" && job.kind === "plan" && job.retriedAs === undefined;
}

/** Whether Retry applies to the job: an interrupted job that can resume, or a failed one. */
export function retryApplies(job: JobDto): boolean {
  return canResume(job) || canRetry(job);
}

/** What the command needs from the app's half of the module. */
export interface RetryControls {
  /** The user's jobs as the app knows them now. */
  readonly jobs: () => readonly JobDto[];
  /** Resumes the interrupted job, or runs the failed one again as a new job. */
  readonly retry: (job: JobDto) => void;
}

/** A command on one job: the tile's or card's job is `targetJobId`. */
export type RetryContext = BrowseContext & { readonly targetJobId?: string };

/** The module's command (`commands` of `RETRY_MODULE`); without a target job it is disabled. */
export function retryCommands(controls: RetryControls): readonly Command<RetryContext>[] {
  const target = (context: RetryContext) =>
    context.targetJobId === undefined
      ? undefined
      : controls.jobs().find((job) => job.id === context.targetJobId);
  return [
    {
      id: "job.retry",
      titleKey: "commands.job.retry",
      icon: "retry",
      isEnabled: (context) => {
        const job = target(context);
        return job !== undefined && retryApplies(job);
      },
      run: (context) => {
        const job = target(context);
        if (job !== undefined && retryApplies(job)) controls.retry(job);
      },
    },
  ];
}
