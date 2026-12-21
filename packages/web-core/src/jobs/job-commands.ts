/**
 * Commands of the jobs panel and the job cards (principle 7, brief 11.4 and 11.8): open, close or
 * pin the panel and act on one job. A panel or card button runs a job command with `targetJobId`
 * set to its job; from the keyboard (no target) the job commands are disabled, so only
 * `jobs.toggle` has a default key.
 */

import type { JobDto } from "@fdash/contracts";
import type { CommandIcon } from "../commands/command-icons.ts";
import type { Command } from "../commands/command-registry.ts";
import { canCancel, canClear, canDiscard, canResume, canRetry, isActiveJob } from "./job-list.ts";

export type JobActionKind = "cancel" | "resume" | "retry" | "discard";

export interface JobsContext {
  readonly jobs: readonly JobDto[];
  /** The job a command acts on (a drawer button's job). */
  readonly targetJobId?: string;
  readonly toggleJobs: () => void;
  /** Keeps the jobs panel open when the user clicks elsewhere, or lets it close again. */
  readonly toggleJobsPin: () => void;
  /** Opens the jobs list with this job scrolled into view (a jobs bar chip's text). */
  readonly showJob: (jobId: string) => void;
  /** Hides a job's card in the corner (the job stays in the panel). */
  readonly dismissJobCard: (jobId: string) => void;
  /** Shows the job's conflict question. */
  readonly answerJob: (jobId: string) => void;
  readonly runJobAction: (jobId: string, action: JobActionKind) => void;
  /** Removes the done and cancelled jobs from the history ("Clear finished", on the server). */
  readonly clearFinishedJobs: () => void;
  /** Shows the report a plugin task produced (M5); without it the command is disabled. */
  readonly showJobReport?: (jobId: string) => void;
  /** Shows the plan a plugin task proposed, to confirm or discard it (M5). */
  readonly reviewJobPlan?: (jobId: string, planId: string) => void;
}

type JobCommand = Command<JobsContext>;

/** A plugin task that ended with a report (its rows come from the core on request). */
function hasReport(job: JobDto): boolean {
  return job.kind === "pluginTask" && job.status === "succeeded" && job.result?.report !== undefined;
}

/** A plugin task that ended proposing a plan, which waits for the user's confirmation. */
function proposedPlan(job: JobDto): boolean {
  return job.kind === "pluginTask" && job.status === "succeeded" && job.result?.planId !== undefined;
}

function target(context: JobsContext): JobDto | undefined {
  return context.targetJobId === undefined
    ? undefined
    : context.jobs.find((job) => job.id === context.targetJobId);
}

function onJob(
  id: string,
  titleKey: string,
  icon: CommandIcon,
  applies: (job: JobDto) => boolean,
  run: (context: JobsContext, job: JobDto) => void,
): JobCommand {
  return {
    id,
    titleKey,
    icon,
    isEnabled: (context) => {
      const job = target(context);
      return job !== undefined && applies(job);
    },
    run: (context) => {
      const job = target(context);
      if (job !== undefined) run(context, job);
    },
  };
}

export const JOB_COMMANDS: readonly JobCommand[] = [
  {
    id: "jobs.toggle",
    titleKey: "commands.jobs.toggle",
    icon: "jobs",
    run: (context) => context.toggleJobs(),
  },
  {
    id: "jobs.togglePin",
    titleKey: "commands.jobs.togglePin",
    icon: "pin",
    run: (context) => context.toggleJobsPin(),
  },
  // "Clear finished" in the jobs list (owner decision 2026-12-21): failed jobs stay for Retry.
  {
    id: "jobs.clearFinished",
    titleKey: "commands.jobs.clearFinished",
    icon: "clearFinished",
    isEnabled: (context) => context.jobs.some(canClear),
    run: (context) => context.clearFinishedJobs(),
  },
  onJob(
    "job.answer",
    "commands.job.answer",
    "answer",
    (job) => job.status === "waitingInput" && job.question !== undefined,
    (context, job) => context.answerJob(job.id),
  ),
  onJob("job.cancel", "commands.job.cancel", "cancel", canCancel, (context, job) =>
    context.runJobAction(job.id, "cancel"),
  ),
  onJob("job.resume", "commands.job.resume", "resume", canResume, (context, job) =>
    context.runJobAction(job.id, "resume"),
  ),
  onJob("job.remove", "commands.job.remove", "remove", canDiscard, (context, job) =>
    context.runJobAction(job.id, "discard"),
  ),
  // Retry on a failed chip of the jobs bar and on a failed job in the list (owner decisions
  // 2026-12-21): an interrupted job is resumed (the same job, its finished steps skipped), a
  // failed one runs again as a new job from its plan (the failed one stays in the history).
  onJob(
    "job.retry",
    "commands.job.retry",
    "retry",
    (job) => canResume(job) || canRetry(job),
    (context, job) => context.runJobAction(job.id, job.status === "interrupted" ? "resume" : "retry"),
  ),
  onJob(
    "job.showDetails",
    "commands.job.showDetails",
    "info",
    () => true,
    (context, job) => context.showJob(job.id),
  ),
  {
    ...onJob("job.showReport", "commands.job.showReport", "viewFile", hasReport, (context, job) =>
      context.showJobReport?.(job.id),
    ),
    isEnabled: (context) => {
      const job = target(context);
      return context.showJobReport !== undefined && job !== undefined && hasReport(job);
    },
  },
  {
    ...onJob("job.reviewPlan", "commands.job.reviewPlan", "open", proposedPlan, (context, job) => {
      if (job.result?.planId !== undefined) context.reviewJobPlan?.(job.id, job.result.planId);
    }),
    isEnabled: (context) => {
      const job = target(context);
      return context.reviewJobPlan !== undefined && job !== undefined && proposedPlan(job);
    },
  },
  onJob(
    "job.dismissCard",
    "commands.job.dismissCard",
    "dismiss",
    (job) => !isActiveJob(job),
    (context, job) => context.dismissJobCard(job.id),
  ),
];

/**
 * Ids of the commands a row of the jobs list offers as text buttons below its label, besides the
 * glyphs it shares with its chip (`job-tiles.ts`): a plugin task's report and proposed plan.
 */
export const JOB_ROW_EXTRA_COMMAND_IDS = ["job.showReport", "job.reviewPlan"] as const;

/**
 * Ids of the commands an outcome card in the corner offers, in order: Retry on a failure, the
 * report or plan of a plugin task, and Dismiss; removing the job stays in the panel.
 */
export const JOB_CARD_COMMAND_IDS = [
  "job.retry",
  "job.showReport",
  "job.reviewPlan",
  "job.dismissCard",
] as const;
