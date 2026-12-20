/**
 * Commands of the jobs drawer (principle 7, brief 11.4 and 11.8): open or close the drawer and act
 * on one job. A drawer button runs a job command with `targetJobId` set to its job; from the
 * keyboard (no target) the job commands are disabled, so only `jobs.toggle` has a default key.
 */
import type { JobDto } from "@fdash/contracts";
import type { Command } from "../commands/command-registry.ts";
import { canCancel, canDiscard, canResume } from "./job-list.ts";

export type JobActionKind = "cancel" | "resume" | "discard";

export interface JobsContext {
  readonly jobs: readonly JobDto[];
  /** The job a command acts on (a drawer button's job). */
  readonly targetJobId?: string;
  readonly toggleJobs: () => void;
  /** Shows the job's conflict question. */
  readonly answerJob: (jobId: string) => void;
  readonly runJobAction: (jobId: string, action: JobActionKind) => void;
}

type JobCommand = Command<JobsContext>;

function target(context: JobsContext): JobDto | undefined {
  return context.targetJobId === undefined
    ? undefined
    : context.jobs.find((job) => job.id === context.targetJobId);
}

function onJob(
  id: string,
  titleKey: string,
  applies: (job: JobDto) => boolean,
  run: (context: JobsContext, job: JobDto) => void,
): JobCommand {
  return {
    id,
    titleKey,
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
  { id: "jobs.toggle", titleKey: "commands.jobs.toggle", run: (context) => context.toggleJobs() },
  onJob(
    "job.answer",
    "commands.job.answer",
    (job) => job.status === "waitingInput" && job.question !== undefined,
    (context, job) => context.answerJob(job.id),
  ),
  onJob("job.cancel", "commands.job.cancel", canCancel, (context, job) =>
    context.runJobAction(job.id, "cancel"),
  ),
  onJob("job.resume", "commands.job.resume", canResume, (context, job) =>
    context.runJobAction(job.id, "resume"),
  ),
  onJob("job.remove", "commands.job.remove", canDiscard, (context, job) =>
    context.runJobAction(job.id, "discard"),
  ),
];

/** Ids of the job commands, in the order the drawer shows them. */
export const JOB_ACTION_COMMAND_IDS = ["job.answer", "job.cancel", "job.resume", "job.remove"] as const;
